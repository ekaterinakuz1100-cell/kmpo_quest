import fs from 'node:fs';
import path from 'node:path';
import {
  COLLECTIONS,
  COLLECTION_NAMES,
  type ArchiveCollections,
  type CollectionName,
  type PlainRow,
  emptyCollections,
  idOfRow,
  rowUpdatedAt,
  toPlainRow,
} from './collections';
import { logger } from './logger';

interface ArchiveFile {
  version: 1;
  updatedAt: string;
  meta: {
    dirty: boolean;
    lastSyncAt: string | null;
  };
  collections: ArchiveCollections;
}

/**
 * Локальный JSON-архив на сервере. Пишется атомарно (tmp + rename), с резервной копией .bak.
 * Используется как резервное хранилище при недоступности PostgreSQL и как кэш для офлайн-чтения.
 */
export class ArchiveStore {
  private data: ArchiveFile;

  constructor(public readonly filePath: string) {
    this.data = this.load();
  }

  private load(): ArchiveFile {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const empty = (): ArchiveFile => ({
      version: 1,
      updatedAt: new Date().toISOString(),
      meta: { dirty: false, lastSyncAt: null },
      collections: emptyCollections(),
    });

    const readFile = (candidate: string): ArchiveFile | null => {
      try {
        if (!fs.existsSync(candidate)) return null;
        const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'));
        if (!parsed || typeof parsed !== 'object' || !parsed.collections) return null;
        const file: ArchiveFile = {
          version: 1,
          updatedAt: parsed.updatedAt || new Date().toISOString(),
          meta: {
            dirty: Boolean(parsed.meta?.dirty),
            lastSyncAt: parsed.meta?.lastSyncAt ?? null,
          },
          collections: emptyCollections(),
        };
        for (const name of COLLECTION_NAMES) {
          const source = parsed.collections?.[name];
          if (source && typeof source === 'object') {
            for (const [id, row] of Object.entries(source)) {
              if (row && typeof row === 'object') file.collections[name][id] = toPlainRow(name, row as PlainRow);
            }
          }
        }
        return file;
      } catch {
        return null;
      }
    };

    const main = readFile(this.filePath);
    if (main) return main;

    const backup = readFile(`${this.filePath}.bak`);
    if (backup) {
      logger.warn('Архив был повреждён — восстановлена резервная копия .bak', { archive: this.filePath });
      this.data = backup;
      try {
        fs.copyFileSync(`${this.filePath}.bak`, this.filePath);
      } catch {
        // ignore
      }
      return backup;
    }

    if (fs.existsSync(this.filePath)) {
      const corrupted = `${this.filePath}.corrupt-${Date.now()}`;
      try {
        fs.renameSync(this.filePath, corrupted);
      } catch {
        // ignore
      }
      logger.error('Файл архива повреждён и не может быть прочитан — создан пустой архив', { corrupted });
    }
    return empty();
  }

  save(): void {
    this.data.updatedAt = new Date().toISOString();
    const directory = path.dirname(this.filePath);
    fs.mkdirSync(directory, { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');

    // Резервная копия предыдущего валидного файла.
    if (fs.existsSync(this.filePath)) {
      try {
        fs.copyFileSync(this.filePath, `${this.filePath}.bak`);
      } catch {
        // не критично
      }
    }
    fs.renameSync(tmp, this.filePath);
  }

  get meta() {
    return this.data.meta;
  }

  setMeta(patch: Partial<ArchiveFile['meta']>): void {
    this.data.meta = { ...this.data.meta, ...patch };
    this.save();
  }

  all(collection: CollectionName): PlainRow[] {
    return Object.values(this.data.collections[collection]);
  }

  active(collection: CollectionName): PlainRow[] {
    return this.all(collection).filter((row) => !row.deletedAt);
  }

  get(collection: CollectionName, id: string): PlainRow | null {
    return this.data.collections[collection]?.[id] ?? null;
  }

  findOne(collection: CollectionName, predicate: (row: PlainRow) => boolean): PlainRow | null {
    return this.all(collection).find(predicate) ?? null;
  }

  find(collection: CollectionName, predicate: (row: PlainRow) => boolean): PlainRow | null {
    return this.all(collection).find(predicate) ?? null;
  }

  /**
   * Кладёт строку в архив.
   * dirty=true означает локальное изменение, сделанное без БД (нужно синхронизировать).
   */
  put(collection: CollectionName, row: PlainRow, options: { dirty?: boolean; save?: boolean } = {}): PlainRow {
    const cfg = COLLECTIONS[collection];
    const plain = toPlainRow(collection, row);
    const id = idOfRow(collection, plain);
    if (!id) throw new Error(`Не удалось определить идентификатор строки коллекции ${collection}`);
    if (!plain.updatedAt) plain.updatedAt = new Date().toISOString();
    if (cfg.hasDeletedAt && plain.deletedAt === undefined) plain.deletedAt = null;
    this.data.collections[collection][id] = plain;
    if (options.dirty) this.data.meta.dirty = true;
    if (options.save !== false) this.save();
    return plain;
  }

  /** Кладёт только если в архиве нет строки или она старее. Используется для зеркалирования БД. */
  putIfNewer(collection: CollectionName, row: PlainRow, options: { dirty?: boolean; save?: boolean } = {}): boolean {
    const plain = toPlainRow(collection, row);
    const id = idOfRow(collection, plain);
    const existing = this.get(collection, id);
    if (existing && rowUpdatedAt(existing) > rowUpdatedAt(plain)) return false;
    if (existing && rowUpdatedAt(existing) === rowUpdatedAt(plain) && JSON.stringify(existing) === JSON.stringify(plain)) {
      return false;
    }
    this.put(collection, plain, options);
    return true;
  }

  mirrorMany(collection: CollectionName, rows: PlainRow[]): void {
    let changed = false;
    for (const row of rows) {
      const plain = toPlainRow(collection, row);
      const id = idOfRow(collection, plain);
      const existing = this.get(collection, id);
      if (!existing || rowUpdatedAt(plain) >= rowUpdatedAt(existing)) {
        if (!existing || JSON.stringify(existing) !== JSON.stringify(plain)) {
          this.data.collections[collection][id] = plain;
          changed = true;
        }
      }
    }
    if (changed) this.save();
  }

  /** Удаляет строку из архива физически. Для users запрещено. */
  hardDelete(collection: CollectionName, id: string, save = true): boolean {
    if (COLLECTIONS[collection].neverDelete) {
      logger.warn('Попытка удалить постоянную запись staff-кода отклонена', { collection, id });
      return false;
    }
    const existed = Boolean(this.data.collections[collection][id]);
    if (existed) {
      delete this.data.collections[collection][id];
      if (save) this.save();
    }
    return existed;
  }

  /** Удаляет старые tombstones из архива (users никогда не затрагивается). */
  pruneTombstones(cutoffMs: number): number {
    let removed = 0;
    for (const name of COLLECTION_NAMES) {
      const cfg = COLLECTIONS[name];
      if (cfg.neverDelete || !cfg.hasDeletedAt) continue;
      for (const [id, row] of Object.entries(this.data.collections[name])) {
        if (row.deletedAt && new Date(row.deletedAt).getTime() < cutoffMs) {
          delete this.data.collections[name][id];
          removed += 1;
        }
      }
    }
    if (removed > 0) this.save();
    return removed;
  }

  collectionCounts(): Record<string, number> {
    return Object.fromEntries(
      COLLECTION_NAMES.map((name) => [
        name,
        Object.keys(this.data.collections[name]).length,
      ]),
    );
  }

  replaceCollections(next: ArchiveCollections, meta: Partial<ArchiveFile['meta']> = {}): void {
    this.data.collections = next;
    this.data.meta = { ...this.data.meta, ...meta };
    this.save();
  }
}
