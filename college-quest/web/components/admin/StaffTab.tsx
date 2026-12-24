'use client';

import { useState, type FormEvent } from 'react';
import {
  Check,
  Copy,
  Info,
  KeyRound,
  LockKeyhole,
  ShieldCheck,
  TriangleAlert,
  UserPlus,
  UserRoundCheck,
  UserRoundX,
} from 'lucide-react';
import { api, getErrorMessage } from '@/lib/api';
import { copyToClipboard } from '@/lib/clipboard';
import { formatShortDate, roleLabel } from '@/lib/format';
import type { StaffUser } from '@/lib/types';
import type { AdminToast } from './AdminApp';

interface StaffTabProps {
  users: StaffUser[];
  onChanged: () => Promise<void>;
  onToast: (kind: AdminToast['kind'], message: string) => void;
}

/**
 * Управление преподавателями. Спецкоды постоянные: создаются один раз, не меняются,
 * не обнуляются и не удаляются. Деактивация лишь отключает доступ и завершает сессии.
 */
export function StaffTab({ users, onChanged, onToast }: StaffTabProps) {
  const [label, setLabel] = useState('');
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [created, setCreated] = useState<StaffUser | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const copy = async (user: StaffUser) => {
    if (!user.accessCode) return;
    const ok = await copyToClipboard(user.accessCode);
    if (ok) {
      setCopiedId(user.id);
      window.setTimeout(() => setCopiedId((current) => (current === user.id ? null : current)), 1700);
      onToast('success', 'Спецкод скопирован');
    } else {
      onToast('error', 'Не удалось скопировать — выделите код вручную');
    }
  };

  const create = async (event: FormEvent) => {
    event.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const response = await api.adminCreateTeacher(label.trim() || null);
      setCreated(response.user);
      setLabel('');
      onToast('success', 'Преподаватель создан. Передайте ему спецкод для входа.');
      await onChanged();
    } catch (err) {
      const message = getErrorMessage(err, 'Не удалось создать преподавателя');
      setError(message);
      onToast('error', message);
    } finally {
      setCreating(false);
    }
  };

  const toggleActive = async (user: StaffUser) => {
    if (user.role === 'ADMIN') return;
    const nextActive = !user.isActive;
    if (
      !nextActive &&
      !window.confirm(
        `Деактивировать преподавателя «${user.label || 'без подписи'}»?\n\nДоступ по спецкоду будет отозван, активные сессии панели завершатся. Сам спецкод сохранится без изменений — доступ можно вернуть в любой момент.`,
      )
    ) {
      return;
    }
    setBusyId(user.id);
    try {
      await api.adminUpdateStaff(user.id, { isActive: nextActive });
      onToast('success', nextActive ? 'Доступ преподавателя восстановлен. Спецкод не изменился.' : 'Доступ преподавателя отозван. Спецкод сохранён.');
      await onChanged();
    } catch (err) {
      onToast('error', getErrorMessage(err, 'Не удалось изменить статус преподавателя'));
    } finally {
      setBusyId(null);
    }
  };

  const teachers = users.filter((user) => user.role === 'TEACHER');
  const admins = users.filter((user) => user.role === 'ADMIN');

  return (
    <div className="staff-tab">
      <section className="admin-card staff-intro">
        <div className="staff-intro__icon"><KeyRound size={28} /></div>
        <div>
          <div className="eyebrow">Только специальные коды</div>
          <h2>Учётные записи без логинов и паролей</h2>
          <p>
            Преподаватель входит в панель по постоянному спецкоду, который вы генерируете здесь. Коды хранятся в БД и
            архиве, не обнуляются и не удаляются ни при очистке, ни при деактивации.
          </p>
        </div>
        <div className="staff-intro__count">
          <b>{teachers.length}</b>
          <span>{teachers.length === 1 ? 'преподаватель' : teachers.length > 1 && teachers.length < 5 ? 'преподавателя' : 'преподавателей'}</span>
        </div>
      </section>

      <div className="staff-grid">
        <section className="admin-card staff-create">
          <div className="admin-card__head">
            <div>
              <div className="eyebrow">Новый доступ</div>
              <h3>Создать преподавателя</h3>
            </div>
            <UserPlus size={22} />
          </div>
          <form onSubmit={create} className="staff-create__form">
            <label className="field">
              <span className="field-label">Подпись (необязательно)</span>
              <input
                className="input"
                value={label}
                onChange={(event) => {
                  setLabel(event.target.value);
                  if (error) setError(null);
                }}
                placeholder="Например, Анна Петровна · мастер-класс 1"
                maxLength={120}
                disabled={creating}
              />
              <span className="field-hint">Нужна только для удобства в списке. Не является логином.</span>
            </label>
            <button type="submit" className="btn btn-primary btn-block btn-lg" disabled={creating}>
              <UserPlus size={18} /> {creating ? 'Создаём доступ…' : 'Создать преподавателя и код'}
            </button>
          </form>

          {error && (
            <div className="alert alert--error" role="alert">
              <TriangleAlert size={17} /> <span>{error}</span>
            </div>
          )}

          {created && (
            <div className="staff-created" aria-live="polite">
              <div className="staff-created__head">
                <ShieldCheck size={18} />
                <b>Преподаватель создан</b>
                <button type="button" className="icon-btn" onClick={() => setCreated(null)} aria-label="Скрыть созданный код">
                  ×
                </button>
              </div>
              <span>Передайте этот спецкод преподавателю одним из надёжных способов:</span>
              <div className="staff-created__code-row">
                <code>{created.accessCode}</code>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => void copy(created)}>
                  {copiedId === created.id ? <Check size={16} /> : <Copy size={16} />}
                  {copiedId === created.id ? 'Скопировано' : 'Скопировать'}
                </button>
              </div>
              <small>Код постоянный. Он не изменится при деактивации и не будет удалён очисткой.</small>
            </div>
          )}

          <div className="staff-note">
            <Info size={16} />
            <span>
              Преподаватель не регистрируется самостоятельно. После создания он может генерировать коды станций и смотреть
              прогресс участников по коду сессии.
            </span>
          </div>
        </section>

        <section className="admin-card staff-list-card">
          <div className="admin-card__head">
            <div>
              <div className="eyebrow">Постоянные спецкоды</div>
              <h3>Команда организаторов</h3>
            </div>
            <span className="count-pill">{users.length}</span>
          </div>

          <div className="staff-list">
            {admins.map((user) => (
              <div className="staff-row staff-row--admin" key={user.id}>
                <div className="staff-row__avatar">А</div>
                <div className="staff-row__main">
                  <div className="staff-row__title">
                    <b>{user.label || 'Администратор'}</b>
                    <span className="role-badge role-badge--admin">Администратор</span>
                    <span className="status-chip status-chip--on">Активен</span>
                  </div>
                  <div className="staff-row__code">
                    <code>{user.accessCode}</code>
                    <button type="button" className="icon-btn" onClick={() => void copy(user)} aria-label="Скопировать спецкод администратора">
                      {copiedId === user.id ? <Check size={16} /> : <Copy size={16} />}
                    </button>
                  </div>
                  <small className="staff-row__meta">Создан {formatShortDate(user.createdAt)} · постоянный код, изменить или удалить нельзя</small>
                </div>
                <div className="staff-row__action staff-row__protected" title="Учётная запись администратора защищена">
                  <LockKeyhole size={17} />
                  <span>Защищён</span>
                </div>
              </div>
            ))}

            {teachers.map((user) => (
              <div className={`staff-row ${user.isActive ? '' : 'is-inactive'}`} key={user.id}>
                <div className="staff-row__avatar">{user.isActive ? 'П' : '×'}</div>
                <div className="staff-row__main">
                  <div className="staff-row__title">
                    <b>{user.label || 'Преподаватель без подписи'}</b>
                    <span className="role-badge role-badge--teacher">Преподаватель</span>
                    <span className={`status-chip ${user.isActive ? 'status-chip--on' : 'status-chip--off'}`}>
                      {user.isActive ? 'Активен' : 'Доступ отозван'}
                    </span>
                  </div>
                  <div className="staff-row__code">
                    <code>{user.accessCode}</code>
                    <button type="button" className="icon-btn" onClick={() => void copy(user)} aria-label="Скопировать спецкод преподавателя">
                      {copiedId === user.id ? <Check size={16} /> : <Copy size={16} />}
                    </button>
                  </div>
                  <small className="staff-row__meta">
                    Создан {formatShortDate(user.createdAt)} · {user.isActive ? 'может входить в панель' : 'вход отключён, код сохранён'}
                  </small>
                </div>
                <div className="staff-row__action">
                  <button
                    type="button"
                    className={`btn btn-sm ${user.isActive ? 'btn-outline-danger' : 'btn-outline'}`}
                    onClick={() => void toggleActive(user)}
                    disabled={busyId === user.id}
                  >
                    {user.isActive ? <UserRoundX size={16} /> : <UserRoundCheck size={16} />}
                    {busyId === user.id ? 'Сохраняем…' : user.isActive ? 'Деактивировать' : 'Активировать'}
                  </button>
                </div>
              </div>
            ))}

            {teachers.length === 0 && (
              <div className="staff-empty">
                <UserPlus size={26} />
                <b>Преподавателей пока нет</b>
                <p>Создайте первую учётную запись в форме слева — спецкод сгенерируется автоматически.</p>
              </div>
            )}
          </div>

          <div className="staff-list-card__foot">
            <ShieldCheck size={15} />
            <span>
              При деактивации активные сессии панели завершаются, но сам спецкод остаётся в базе и архиве без изменений.
            </span>
          </div>
        </section>
      </div>
    </div>
  );
}
