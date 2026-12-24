'use client';

import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  ArrowDown,
  ArrowRight,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock3,
  Copy,
  QrCode,
  ScanLine,
  Ticket,
  TriangleAlert,
} from 'lucide-react';
import { Mascot } from '../Mascot';
import { StationIcon } from '../StationIcon';
import { copyToClipboard } from '@/lib/clipboard';
import {
  formatDate,
  formatDateTimeFull,
  groupSessionCode,
  pluralRu,
} from '@/lib/format';
import type { Content, ParticipantState } from '@/lib/types';

interface HeroProps {
  content: Content;
  state: ParticipantState | null;
  onOpenPassport: () => void;
  onScan: () => void;
}

export function Hero({ content, state, onOpenPassport, onScan }: HeroProps) {
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const eventActive = content.event.isActive && (state?.event.isActive ?? true);
  const canParticipate = Boolean(state) && eventActive;
  const stations = content.stations;
  const progress = state?.progress ?? [];
  const completedAll = Boolean(state?.completedAll) && eventActive;
  const code = state?.session.code ?? '';
  const dateLabel = content.event.eventAt ? formatDate(content.event.eventAt, { weekday: 'long' }) : '';

  useEffect(() => {
    let cancelled = false;
    if (!code) {
      setQrDataUrl('');
      return;
    }
    QRCode.toDataURL(code, {
      width: 300,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#202736', light: '#FFFFFF' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [code]);

  const handleCopy = async () => {
    if (!code) return;
    const ok = await copyToClipboard(code);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1700);
    }
  };

  return (
    <section className="hero" id="top">
      <div className="hero__pattern" aria-hidden="true" />
      <div className="hero__orb hero__orb--one" aria-hidden="true" />
      <div className="hero__orb hero__orb--two" aria-hidden="true" />

      <div className="container hero__inner">
        <div className="hero__content">
          <div className="hero__event-line">
            <span className="hero__event-dot" />
            <span>{content.event.title || 'День открытых дверей'}</span>
            {dateLabel && (
              <>
                <span className="hero__event-sep" />
                <span className="hero__event-date">
                  <CalendarDays size={14} /> {dateLabel}
                </span>
              </>
            )}
          </div>

          <p className="hero__welcome">Добро пожаловать в Колледж Президентской академии!</p>

          <h1 className="hero__title">
            Собери <span className="hero__title-five">5 кодов</span> —<br />
            открой своё <em>будущее.</em>
          </h1>

          <p className="hero__lead">
            Пройди станции, познакомься с колледжем и забери мерч.
          </p>

          {!eventActive && (
            <div className="hero__paused" role="status">
              <TriangleAlert size={18} />
              <div><b>Приём кодов приостановлен.</b></div>
            </div>
          )}

          <div className="hero__actions">
            {completedAll ? (
              <button type="button" className="btn btn-primary btn-lg" onClick={onOpenPassport}>
                <CheckCircle2 size={20} /> Показать мой результат
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-lg"
                onClick={onScan}
                disabled={!canParticipate}
              >
                <ScanLine size={20} /> {eventActive ? 'Сканировать QR' : 'Мероприятие завершено'}
              </button>
            )}
            <a href="#programs" className="btn btn-ghost btn-lg">
              Смотреть программы <ArrowDown size={18} />
            </a>
          </div>

        </div>

        <div className="hero__visual">
          <div className="hero__mascot">
            <Mascot
              messages={[
                completedAll
                  ? 'Ты прошёл весь маршрут! Покажи экран на стойке в холле — тебя ждёт мерч.'
                  : 'Привет! Рад видеть тебя в колледже!',
                completedAll ? 'Спасибо, что был с нами!' : 'Начни с официальной части — там будет интересно.',
                'Загляни на мастер-классы: попробуй себя в деле.',
                'Загляни в расписание, чтобы ничего не пропустить.',
              ]}
            />
          </div>

          <div className="passport">
            <div className="passport__notch passport__notch--left" aria-hidden="true" />
            <div className="passport__notch passport__notch--right" aria-hidden="true" />
            <div className="passport__top">
              <span className="passport__label">
                <Ticket size={16} /> Паспорт маршрута
              </span>
              <span className={`passport__state ${completedAll ? 'is-complete' : canParticipate ? 'is-active' : 'is-paused'}`}>
                {completedAll ? 'Маршрут пройден' : canParticipate ? 'Маршрут открыт' : 'Приём приостановлен'}
              </span>
            </div>

            {state ? (
              <>
                <div className="passport__main">
                  <div className="passport__qr">
                    {qrDataUrl ? (
                      <img src={qrDataUrl} alt={`QR-код сессии ${code}`} width={122} height={122} />
                    ) : (
                      <div className="qr-placeholder qr-placeholder--small" aria-hidden="true">
                        <QrCode size={38} />
                      </div>
                    )}
                  </div>
                  <div className="passport__code-block">
                    <span className="field-label">Твой код сессии</span>
                    <div className="passport__code">{groupSessionCode(code)}</div>
                    <button type="button" className="passport__copy" onClick={handleCopy}>
                      {copied ? <Check size={14} /> : <Copy size={14} />}
                      {copied ? 'Скопировано' : 'Скопировать'}
                    </button>
                    <span className="passport__expires">
                      <Clock3 size={13} /> Действует до {formatDateTimeFull(state.session.expiresAt)}
                    </span>
                  </div>
                </div>

                <div className="passport__progress">
                  <div className="passport__progress-head">
                    <span>Собрано кодов</span>
                    <b>
                      {state.completedCount} <small>/ {state.totalStations}</small>
                    </b>
                  </div>
                  <div className="passport__segments" aria-hidden="true">
                    {stations.map((station) => (
                      <span
                        key={station.id}
                        className={progress.some((entry) => entry.stationId === station.id) ? 'is-filled' : ''}
                      />
                    ))}
                  </div>
                  <p>
                    {completedAll
                      ? 'Все этапы пройдены — забери мерч на информационной стойке в холле.'
                      : state.completedCount > 0
                        ? `Ещё ${Math.max(0, state.totalStations - state.completedCount)} ${pluralRu(state.totalStations - state.completedCount, 'код', 'кода', 'кодов')} — и мерч твой.`
                        : 'Первый код — на официальной части. Начни маршрут прямо сейчас.'}
                  </p>
                </div>
              </>
            ) : (
              <div className="passport__paused">
                <div className="passport__paused-icon">
                  <Ticket size={30} />
                </div>
                <h3>Маршрут пока недоступен</h3>
                <p>
                  {eventActive
                    ? 'Обновите страницу, чтобы открыть маршрут.'
                    : 'Мероприятие завершено. Спасибо, что был с нами!'}
                </p>
              </div>
            )}

            <div className="passport__bottom">
              <span className="passport__id">{content.event.title?.slice(0, 28) || 'День открытых дверей'}</span>
              <button type="button" className="passport__open" onClick={onOpenPassport}>
                {state ? 'Открыть QR и перенос' : 'Войти по коду сессии'} <ArrowRight size={15} />
              </button>
            </div>
          </div>

          <div className="hero__sticker" aria-hidden="true">
            <span className="hero__sticker-big">5</span>
            <span className="hero__sticker-text">
              кодов =<br />
              мерч
            </span>
          </div>
        </div>
      </div>

      <div className="container">
        <div className="route-strip" aria-label="Этапы маршрута">
          <div className="route-strip__title">
            <span className="eyebrow">Твой маршрут</span>
            <b>
              {state ? `${state.completedCount} из ${state.totalStations}` : '5 этапов'}
            </b>
          </div>
          <div className="route-strip__list">
            {stations.map((station, index) => {
              const done = progress.some((entry) => entry.stationId === station.id);
              return (
                <a key={station.id} href="#quest" className={`route-step ${done ? 'is-done' : ''}`}>
                  <span className="route-step__dot">
                    {done ? <Check size={14} /> : <StationIcon icon={station.icon} size={16} />}
                  </span>
                  <span className="route-step__text">
                    <small>0{index + 1}</small>
                    <span>{station.name}</span>
                  </span>
                </a>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
