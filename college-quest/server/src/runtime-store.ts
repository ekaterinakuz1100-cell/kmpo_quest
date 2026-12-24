import type { ArchiveStore } from './archive';

let store: ArchiveStore | null = null;

export function setArchiveStore(instance: ArchiveStore): void {
  store = instance;
}

export function getArchiveStore(): ArchiveStore {
  if (!store) throw new Error('ArchiveStore не инициализирован');
  return store;
}
