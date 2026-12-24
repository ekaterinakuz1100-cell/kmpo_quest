'use client';

import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  ExternalLink,
  Gift,
  LockKeyhole,
  ScanLine,
  Sparkles,
  Ticket,
  TriangleAlert,
} from 'lucide-react';
import { StationIcon } from '../StationIcon';
import {
  formatShortDate,
  methodLabel,
  pluralRu,
} from '@/lib/format';
import type { Content, ParticipantState, Station } from '@/lib/types';

interface MerchSectionProps {
  content: Content;
  state: ParticipantState | null;
  onScan: () => void;
  onLinkClick: (station: Station) => void;
  onOpenPassport: () => void;
}

const LINK_LABELS: Record<string, string> = {
  vk: 'Подписаться во ВКонтакте',
  max: 'Подписаться в MAX',
};

/**
 * Блок 3 ТЗ + основной интерактивный маршрут: 5 этапов, статусы, сканирование/ввод кодов,
 * кликабельные ссылки ВК и MAX. Переход по ссылке засчитывает этап 4/5 (проверить подписку
 * технически невозможно, поэтому фиксируется факт перехода).
 */
export function MerchSection({ content, state, onScan, onLinkClick, onOpenPassport }: MerchSectionProps) {
  const eventActive = content.event.isActive && (state?.event.isActive ?? true);
  const canAct = Boolean(state) && eventActive;
  const stations = content.stations;
  const progressByStation = new Map((state?.progress ?? []).map((entry) => [entry.stationId, entry]));
  const completedCount = state?.progress.filter((entry) => stations.some((station) => station.id === entry.stationId)).length ?? 0;
  const total = stations.length || 5;
  const completedAll = Boolean(state?.completedAll) && eventActive;
  const remaining = Math.max(0, total - completedCount);
  const merch = content.merch;
  const ringRadius = 52;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringProgress = total > 0 ? Math.min(1, completedCount / total) : 0;
  const ringOffset = ringCircumference * (1 - ringProgress);

  return (
    <section className={`section merch-section ${completedAll ? 'is-complete' : ''}`} id="quest">
      <div className="merch-section__pattern" aria-hidden="true" />
      <div className="merch-section__glow" aria-hidden="true" />
      <div className="merch-section__num" aria-hidden="true">
        03
      </div>

      <div className="container">
        <div className="merch-head">
          <div>
            <div className="section-kicker section-kicker--light">
              <span className="section-kicker__num">03</span>
              <span>{merch.eyebrow || 'Бонусная программа'}</span>
            </div>
            <h2 className="section-title section-title--light merch-title">{merch.title}</h2>
          </div>
          <div className="merch-head__aside">
            {merch.subtitle && <p className="merch-subtitle">{merch.subtitle}</p>}
            <div className="merch-head__stamp" aria-hidden="true">
              <Sparkles size={15} />
              <span>5 этапов</span>
              <span className="merch-head__stamp-dot" />
              <span>один маршрут</span>
            </div>
          </div>
        </div>

        <div className="merch-layout">
          <aside className={`merch-prize ${completedAll ? 'is-complete' : ''}`} aria-label="Прогресс и правила получения мерча">
            <div className="merch-prize__top">
              <div className="merch-prize__ring">
                <svg viewBox="0 0 120 120" role="img" aria-label={`Собрано ${completedCount} из ${total} кодов`}>
                  <circle cx="60" cy="60" r={ringRadius} className="merch-prize__ring-bg" />
                  <circle
                    cx="60"
                    cy="60"
                    r={ringRadius}
                    className="merch-prize__ring-fill"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={ringOffset}
                    transform="rotate(-90 60 60)"
                  />
                </svg>
                <div className="merch-prize__ring-center">
                  <b>{completedCount}</b>
                  <span>из {total}</span>
                </div>
              </div>
              <div className="merch-prize__headline">
                <span className="eyebrow eyebrow--gold">Твой результат</span>
                <h3>
                  {completedAll
                    ? 'Маршрут пройден!'
                    : completedCount > 0
                      ? 'Отличный старт!'
                      : 'Начни собирать коды'}
                </h3>
                <p>
                  {completedAll
                    ? 'Все этапы засчитаны. Покажи этот экран на информационной стойке в холле.'
                    : remaining === total
                      ? 'Пройди пять станций — и получишь мерч от колледжа.'
                      : `Осталось ${remaining} ${pluralRu(remaining, 'код', 'кода', 'кодов')} до полного маршрута.`}
                </p>
              </div>
            </div>

            {merch.rules.length > 0 && (
              <ul className="merch-rules">
                {merch.rules.map((rule, index) => (
                  <li key={`${index}-${rule}`}>
                    <span className="merch-rules__mark">
                      <Check size={13} />
                    </span>
                    <span>{rule}</span>
                  </li>
                ))}
              </ul>
            )}

            <div className="merch-prize__note">
              <Gift size={20} />
              <span>{merch.prizeNote || 'За подарками приходи на информационную стойку в холле.'}</span>
            </div>

            {completedAll ? (
              <div className="merch-prize__actions">
                <button type="button" className="btn btn-gold btn-block btn-lg" onClick={onOpenPassport}>
                  <Ticket size={19} /> Показать мой QR
                </button>
                <span className="merch-prize__small">
                  <CheckCircle2 size={14} /> Все {total} этапов засчитаны
                </span>
              </div>
            ) : (
              <div className="merch-prize__actions">
                <button type="button" className="btn btn-gold btn-block btn-lg" onClick={onScan} disabled={!canAct}>
                  <ScanLine size={19} /> {eventActive ? 'Сканировать QR' : 'Мероприятие завершено'}
                </button>
              </div>
            )}
          </aside>

          <div className="stages-wrap">
            <div className="stages-head">
              <h3>Пять этапов маршрута</h3>
              <span>
                {completedCount} / {total}
              </span>
            </div>

            {!eventActive && (
              <div className="merch-paused" role="status">
                <TriangleAlert size={19} />
                <span>Мероприятие сейчас не активно: получение и ввод кодов приостановлены.</span>
              </div>
            )}

            <ol className="stage-list">
              {stations.map((station, index) => {
                const done = progressByStation.get(station.id);
                const isLink = station.type === 'LINK';
                const linkLabel = LINK_LABELS[station.icon] || 'Перейти и подписаться';
                const href = station.linkUrl || '#';
                return (
                  <li key={station.id} className={`stage ${done ? 'is-done' : ''} ${isLink ? 'stage--link' : 'stage--code'}`}>
                    <div className="stage__rail" aria-hidden="true">
                      <span className="stage__num">{String(index + 1).padStart(2, '0')}</span>
                      <span className="stage__icon">
                        <StationIcon icon={station.icon} size={22} />
                      </span>
                    </div>

                    <div className="stage__main">
                      <div className="stage__title-row">
                        <h3>{station.name}</h3>
                        {done && (
                          <span className="stage__badge">
                            <Check size={13} /> Засчитано
                          </span>
                        )}
                      </div>
                      <p className="stage__desc">{station.description}</p>
                      <div className="stage__meta">
                        {done && (
                          <span>
                            {methodLabel(done.method)} · {formatShortDate(done.completedAt, true)}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="stage__action">
                      {isLink ? (
                        canAct ? (
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={`btn btn-stage ${done ? 'btn-stage--done' : 'btn-stage--link'}`}
                            onClick={() => onLinkClick(station)}
                          >
                            {done ? 'Открыть ещё раз' : linkLabel}
                            <ExternalLink size={16} />
                          </a>
                        ) : (
                          <span className="btn btn-stage is-disabled" aria-disabled="true">
                            <LockKeyhole size={16} /> Недоступно
                          </span>
                        )
                      ) : done ? (
                        <span className="stage__done-mark" aria-label="Этап пройден">
                          <CheckCircle2 size={28} />
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-stage btn-stage--scan"
                          onClick={onScan}
                          disabled={!canAct}
                        >
                          <ScanLine size={17} /> Сканировать / ввести код
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>

            {state && !completedAll && (
              <div className="stages-foot">
                <button type="button" className="stages-foot__passport" onClick={onOpenPassport}>
                  Открыть маршрут на другом устройстве <ArrowUpRight size={15} />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
