'use client';

import { useEffect, useState, type FormEvent } from 'react';
import {
  CalendarClock,
  CalendarCog,
  CalendarDays,
  Clock3,
  Info,
  Save,
  ShieldCheck,
  TimerReset,
  TriangleAlert,
} from 'lucide-react';
import { api, getErrorMessage } from '@/lib/api';
import { formatDateTimeFull, fromDatetimeLocal, toDatetimeLocal } from '@/lib/format';
import type { Content } from '@/lib/types';
import type { AdminToast } from './AdminApp';

interface EventTabProps {
  event: Content['event'];
  onChanged: () => Promise<void>;
  onToast: (kind: AdminToast['kind'], message: string) => void;
}

/**
 * Редактирование сроков мероприятия. nextEventAt — дата следующего мероприятия:
 * коды всех сессий удаляются за 12 часов до неё (или через 14 дней, что раньше).
 * При сохранении сроки активных сессий пересчитываются; коды сотрудников не затрагиваются.
 */
export function EventTab({ event, onChanged, onToast }: EventTabProps) {
  const [title, setTitle] = useState(event.title);
  const [eventAt, setEventAt] = useState(toDatetimeLocal(event.eventAt));
  const [nextEventAt, setNextEventAt] = useState(toDatetimeLocal(event.nextEventAt));
  const [isActive, setIsActive] = useState(event.isActive);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setTitle(event.title);
    setEventAt(toDatetimeLocal(event.eventAt));
    setNextEventAt(toDatetimeLocal(event.nextEventAt));
    setIsActive(event.isActive);
  }, [event]);

  const submit = async (formEvent: FormEvent) => {
    formEvent.preventDefault();
    if (!title.trim()) {
      setError('Укажите название мероприятия');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const result = await api.adminUpdateEvent({
        title: title.trim(),
        eventAt: fromDatetimeLocal(eventAt),
        nextEventAt: fromDatetimeLocal(nextEventAt),
        isActive,
      });
      onToast(
        'success',
        `Настройки сохранены. Срок действия пересчитан у ${result.updatedSessionCount} сессий участников.`,
      );
      await onChanged();
    } catch (err) {
      const message = getErrorMessage(err, 'Не удалось сохранить настройки мероприятия');
      setError(message);
      onToast('error', message);
    } finally {
      setSaving(false);
    }
  };

  const minNext = toDatetimeLocal(new Date(Date.now() + 60_000).toISOString());

  return (
    <div className="event-tab">
      <div className="event-banner">
        <div className="event-banner__icon"><TimerReset size={26} /></div>
        <div>
          <b>Коды сессий удаляются автоматически</b>
          <p>
            Через 14 дней с момента создания или за 12 часов до начала следующего мероприятия — что наступит раньше. После
            удаления кода все привязанные устройства теряют доступ. Коды станций действуют 30 минут. Спецкоды администратора и
            преподавателей не затрагиваются никогда.
          </p>
        </div>
      </div>

      <div className="event-grid">
        <form className="admin-card event-form" onSubmit={submit}>
          <div className="admin-card__head">
            <div>
              <div className="eyebrow">Параметры события</div>
              <h3>Даты, название и активность</h3>
            </div>
            <CalendarCog size={23} />
          </div>

          <label className="field">
            <span className="field-label">Название мероприятия</span>
            <input
              className="input"
              value={title}
              onChange={(changeEvent) => {
                setTitle(changeEvent.target.value);
                if (error) setError(null);
              }}
              maxLength={200}
              placeholder="День открытых дверей"
              disabled={saving}
            />
            <span className="field-hint">Отображается в шапке приложения и в сводке Excel.</span>
          </label>

          <div className="form-grid form-grid--two">
            <label className="field">
              <span className="field-label">
                <CalendarDays size={15} /> Дата и время текущего мероприятия
              </span>
              <input
                className="input"
                type="datetime-local"
                value={eventAt}
                onChange={(changeEvent) => setEventAt(changeEvent.target.value)}
                disabled={saving}
              />
              <span className="field-hint">Показывается участникам в шапке маршрута. Можно оставить пустым.</span>
            </label>

            <label className="field">
              <span className="field-label">
                <CalendarClock size={15} /> Дата и время следующего мероприятия
              </span>
              <input
                className="input"
                type="datetime-local"
                value={nextEventAt}
                min={minNext}
                onChange={(changeEvent) => setNextEventAt(changeEvent.target.value)}
                disabled={saving}
              />
              <span className="field-hint">
                За 12 часов до этой даты коды всех сессий участников перестанут действовать и будут удалены.
              </span>
            </label>
          </div>

          {nextEventAt && (
            <button type="button" className="btn btn-ghost btn-sm event-form__clear" onClick={() => setNextEventAt('')} disabled={saving}>
              Убрать дату следующего мероприятия
            </button>
          )}

          <div className={`active-toggle ${isActive ? 'is-on' : 'is-off'}`}>
            <label className="active-toggle__control">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(changeEvent) => setIsActive(changeEvent.target.checked)}
                disabled={saving}
              />
              <span className="switch" aria-hidden="true"><span /></span>
              <span className="active-toggle__text">
                <b>Мероприятие активно</b>
                <small>
                  {isActive
                    ? 'Участники могут получать коды сессий, сканировать QR и вводить коды станций.'
                    : 'Приём кодов приостановлен: новые сессии не создаются, ввод кодов станций недоступен. Контент и панель работают.'}
                </small>
              </span>
            </label>
          </div>

          {!isActive && (
            <div className="alert alert--warning" role="status">
              <TriangleAlert size={18} /> <span>После сохранения приём кодов будет остановлен. Включите переключатель, когда снова будете готовы принимать участников.</span>
            </div>
          )}

          {error && (
            <div className="alert alert--error" role="alert">
              <TriangleAlert size={18} /> <span>{error}</span>
            </div>
          )}

          <div className="event-form__actions">
            <button type="submit" className="btn btn-primary btn-lg" disabled={saving}>
              <Save size={18} /> {saving ? 'Сохраняем…' : 'Сохранить настройки'}
            </button>
            <span className="event-form__hint">
              <Info size={14} /> При изменении даты сроки всех активных сессий пересчитываются автоматически.
            </span>
          </div>
        </form>

        <aside className="event-side">
          <section className="admin-card event-rules">
            <div className="eyebrow">Как считаются сроки</div>
            <h3>Правила автоудаления</h3>
            <ol className="event-rules__list">
              <li>
                <span><Clock3 size={18} /></span>
                <div>
                  <b>14 дней с создания кода сессии</b>
                  <small>Стандартный срок жизни кода участника.</small>
                </div>
              </li>
              <li>
                <span><CalendarClock size={18} /></span>
                <div>
                  <b>За 12 часов до следующего мероприятия</b>
                  <small>Если эта дата наступит раньше 14-дневного срока, код удаляется раньше.</small>
                </div>
              </li>
              <li>
                <span><TimerReset size={18} /></span>
                <div>
                  <b>30 минут для кодов станций</b>
                  <small>Через 30 минут код больше не принимается и удаляется автоматически.</small>
                </div>
              </li>
              <li>
                <span><ShieldCheck size={18} /></span>
                <div>
                  <b>Спецкоды сотрудников — бессрочно</b>
                  <small>Не удаляются, не обнуляются и не меняются ни при какой очистке.</small>
                </div>
              </li>
            </ol>
          </section>

          <section className="admin-card event-current">
            <div className="eyebrow">Текущие настройки</div>
            <dl>
              <div>
                <dt>Мероприятие</dt>
                <dd>{event.title}</dd>
              </div>
              <div>
                <dt>Дата проведения</dt>
                <dd>{event.eventAt ? formatDateTimeFull(event.eventAt) : 'не указана'}</dd>
              </div>
              <div>
                <dt>Следующее мероприятие</dt>
                <dd>{event.nextEventAt ? formatDateTimeFull(event.nextEventAt) : 'не задано'}</dd>
              </div>
              <div>
                <dt>Статус</dt>
                <dd>
                  <span className={`status-chip ${event.isActive ? 'status-chip--on' : 'status-chip--off'}`}>
                    {event.isActive ? 'Приём кодов открыт' : 'Приём кодов приостановлен'}
                  </span>
                </dd>
              </div>
            </dl>
          </section>
        </aside>
      </div>
    </div>
  );
}
