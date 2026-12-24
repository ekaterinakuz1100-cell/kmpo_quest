'use client';

import { useState, type FormEvent } from 'react';
import {
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Circle,
  Clock3,
  QrCode,
  Search,
  ShieldCheck,
  TriangleAlert,
  UserRoundSearch,
} from 'lucide-react';
import { StationIcon } from '../StationIcon';
import { api, getErrorMessage } from '@/lib/api';
import {
  formatDateTimeFull,
  formatShortDate,
  groupSessionCode,
  methodLabel,
  normalizeSessionInput,
} from '@/lib/format';
import type { ParticipantState, Station } from '@/lib/types';

interface ParticipantsTabProps {
  stations: Station[];
}

/**
 * Просмотр прогресса любого участника по коду сессии. Это не вход в админку и не создаёт новую сессию:
 * преподаватель или администратор видит только маршрут (без персональных данных).
 */
export function ParticipantsTab({ stations }: ParticipantsTabProps) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ParticipantState | null>(null);

  const search = async (event: FormEvent) => {
    event.preventDefault();
    const normalized = normalizeSessionInput(code);
    if (normalized.length !== 8) {
      setError('Код сессии состоит из 8 символов: S и ещё семь букв или цифр.');
      setResult(null);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await api.staffParticipant(normalized);
      setResult(response);
      setCode(normalized);
    } catch (err) {
      setResult(null);
      setError(getErrorMessage(err, 'Код недействителен'));
    } finally {
      setBusy(false);
    }
  };

  const progressByStation = new Map((result?.progress ?? []).map((entry) => [entry.stationId, entry]));
  const total = stations.length || result?.totalStations || 5;

  return (
    <div className="participants-tab">
      <section className="admin-card participant-search-card">
        <div className="participant-search-card__copy">
          <div className="eyebrow">Вход в сессию участника</div>
          <h2>Посмотреть прогресс по коду</h2>
          <p>
            Введите код сессии участника — откроется его маршрут: какие этапы уже засчитаны, когда и каким способом. Это
            просмотр, а не вход в админку; новый код сессии не создаётся.
          </p>
        </div>
        <form className="participant-search" onSubmit={search}>
          <label className="field">
            <span className="field-label">Код сессии участника</span>
            <div className="participant-search__row">
              <div className="participant-search__input">
                <QrCode size={20} />
                <input
                  className="input input--code"
                  value={code}
                  onChange={(event) => {
                    setCode(normalizeSessionInput(event.target.value));
                    if (error) setError(null);
                  }}
                  placeholder="SXXXXXXX"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  maxLength={8}
                  aria-invalid={Boolean(error)}
                  disabled={busy}
                />
              </div>
              <button type="submit" className="btn btn-primary btn-lg" disabled={busy || code.length !== 8}>
                {busy ? 'Ищем…' : 'Показать'} {!busy && <ArrowRight size={18} />}
              </button>
            </div>
          </label>
          <span className="field-hint">Код виден участнику в приложении в разделе «Мой код».</span>
        </form>
        {error && (
          <div className="alert alert--error participant-search__error" role="alert">
            <TriangleAlert size={18} /> <span>{error}</span>
          </div>
        )}
      </section>

      {result ? (
        <section className="admin-card participant-result" aria-live="polite">
          <div className="participant-result__head">
            <div className="participant-result__identity">
              <div className="participant-result__avatar">
                <ShieldCheck size={26} />
              </div>
              <div>
                <span className="eyebrow">Сессия участника</span>
                <h2>{groupSessionCode(result.session.code)}</h2>
                <div className="participant-result__meta">
                  <span><CalendarClock size={14} /> Создана {formatDateTimeFull(result.session.createdAt)}</span>
                  <span><Clock3 size={14} /> Действует до {formatDateTimeFull(result.session.expiresAt)}</span>
                </div>
              </div>
            </div>
            <div className={`participant-result__score ${result.completedAll ? 'is-complete' : ''}`}>
              <span>{result.completedAll ? 'Маршрут пройден' : 'Прогресс маршрута'}</span>
              <b>
                {result.completedCount} <small>/ {total}</small>
              </b>
              <small>этапов засчитано</small>
            </div>
          </div>

          <div className="participant-result__bar">
            <div className="progress-bar progress-bar--gold" aria-hidden="true">
              <span style={{ width: `${total ? Math.min(100, (result.completedCount / total) * 100) : 0}%` }} />
            </div>
            <span>{total ? Math.round((result.completedCount / total) * 100) : 0}%</span>
          </div>

          <div className="participant-result__stations">
            {stations.length === 0 && <div className="admin-empty">Список станций недоступен</div>}
            {stations.map((station, index) => {
              const entry = progressByStation.get(station.id);
              return (
                <div className={`participant-stage ${entry ? 'is-done' : ''}`} key={station.id}>
                  <div className="participant-stage__status">
                    {entry ? <CheckCircle2 size={22} /> : <Circle size={22} />}
                  </div>
                  <div className="participant-stage__icon">
                    <StationIcon icon={station.icon} size={20} />
                  </div>
                  <div className="participant-stage__text">
                    <div className="participant-stage__title">
                      <span className="participant-stage__num">0{index + 1}</span>
                      <b>{station.name}</b>
                    </div>
                    <small>{station.description}</small>
                  </div>
                  <div className="participant-stage__info">
                    {entry ? (
                      <>
                        <span className="participant-stage__chip">Засчитан</span>
                        <span>{formatShortDate(entry.completedAt, true)}</span>
                        <small>
                          {methodLabel(entry.method)}
                          {entry.codeUsed ? ` · код ${groupSessionCode(entry.codeUsed)}` : ''}
                        </small>
                      </>
                    ) : (
                      <>
                        <span className="participant-stage__chip participant-stage__chip--muted">Не пройден</span>
                        <small>Этап ещё не засчитан</small>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="participant-result__foot">
            <ShieldCheck size={15} />
            <span>
              Персональные данные участника не собираются и не отображаются. Прогресс привязан только к коду сессии.
            </span>
          </div>
        </section>
      ) : (
        <section className="admin-card participant-empty">
          <div className="participant-empty__art" aria-hidden="true">
            <span className="participant-empty__circle" />
            <UserRoundSearch size={46} />
            <span className="participant-empty__qr"><QrCode size={22} /></span>
          </div>
          <h3>Введите код сессии участника</h3>
          <p>
            Здесь появится его маршрут по пяти этапам: статусы, время засчитывания и способ ввода кода. Никакие данные
            участника, кроме кода сессии, не нужны.
          </p>
        </section>
      )}
    </div>
  );
}
