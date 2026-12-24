'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import {
  ArrowRight,
  Camera,
  Check,
  Clock3,
  Copy,
  Keyboard,
  LogIn,
  QrCode,
  TriangleAlert,
} from 'lucide-react';
import { Modal } from './ui/Modal';
import { QrCamera } from './QrCamera';
import { api, getErrorMessage } from '@/lib/api';
import { copyToClipboard } from '@/lib/clipboard';
import {
  extractSessionCodeFromQr,
  formatDateTimeFull,
  groupSessionCode,
  normalizeSessionInput,
} from '@/lib/format';
import type { ParticipantState } from '@/lib/types';

interface SessionModalProps {
  open: boolean;
  onClose: () => void;
  state: ParticipantState | null;
  onLoggedIn: (state: ParticipantState) => void;
}

/**
 * Показывает код сессии (текстом и QR) и позволяет войти по коду с другого устройства
 * или отсканировать QR камерой этого устройства. Вход не создаёт новую сессию.
 */
export function SessionModal({ open, onClose, state, onLoggedIn }: SessionModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [loginCode, setLoginCode] = useState('');
  const [cameraMode, setCameraMode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const copyTimer = useRef<number | null>(null);
  const code = state?.session.code ?? '';

  useEffect(() => {
    if (!open) return;
    setLoginCode('');
    setCameraMode(false);
    setError(null);
    setCopied(false);
  }, [open]);

  useEffect(() => {
    let cancelled = false;
    if (!open || !code) {
      setQrDataUrl('');
      return;
    }
    QRCode.toDataURL(code, {
      width: 480,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#202736', light: '#FFFFFF' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [open, code]);

  useEffect(
    () => () => {
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
    },
    [],
  );

  const handleCopy = async () => {
    if (!code) return;
    const ok = await copyToClipboard(code);
    if (ok) {
      setCopied(true);
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopied(false), 1800);
    } else {
      setError('Не удалось скопировать автоматически — выделите код и скопируйте вручную.');
    }
  };

  const doLogin = async (rawCode: string) => {
    const normalized = normalizeSessionInput(rawCode);
    if (normalized.length !== 8) {
      setError('Проверьте код — в нём 8 символов.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const nextState = await api.loginParticipant(normalized);
      setCameraMode(false);
      setLoginCode('');
      try {
        window.localStorage.setItem('cq_session_code', nextState.session.code);
      } catch {
        // localStorage может быть недоступен в приватном режиме — cookie уже установлена сервером.
      }
      onLoggedIn(nextState);
      onClose();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const submitLogin = (event: FormEvent) => {
    event.preventDefault();
    void doLogin(loginCode);
  };

  const handleDecoded = (text: string) => {
    const parsed = extractSessionCodeFromQr(text);
    if (!parsed) {
      setError('На этом QR-коде нет кода сессии. Наведите камеру на QR из приложения на другом устройстве.');
      return;
    }
    setLoginCode(parsed);
    void doLogin(parsed);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      eyebrow={state ? 'Паспорт маршрута' : 'Перенос прогресса'}
      title={state ? 'Мой код участника' : 'Войти по коду сессии'}
      className="session-modal"
    >
      <div className={`session-modal__grid ${state ? '' : 'session-modal__grid--single'}`}>
        {state && (
          <section className="session-ticket" aria-label="Мой код сессии">
            <div className="session-ticket__top">
              <span className="chip chip--light">
                <QrCode size={14} /> Код участника
              </span>
            </div>
            <div className="session-ticket__main">
              <div className="session-ticket__qr">
                {qrDataUrl ? (
                  <img src={qrDataUrl} alt={`QR-код сессии ${code}`} width={220} height={220} />
                ) : (
                  <div className="qr-placeholder" aria-hidden="true">
                    <QrCode size={56} />
                  </div>
                )}
              </div>
              <div className="session-ticket__info">
                <span className="field-label">Твой код сессии</span>
                <div className="session-code" aria-label={`Код сессии ${code}`}>
                  {groupSessionCode(code)}
                </div>
                <button type="button" className="btn btn-light btn-sm" onClick={handleCopy}>
                  {copied ? <Check size={16} /> : <Copy size={16} />}
                  {copied ? 'Скопировано' : 'Скопировать код'}
                </button>
                <p className="session-ticket__hint">
                  Сохрани код — он понадобится, чтобы открыть маршрут на другом устройстве.
                </p>
              </div>
            </div>
            <div className="session-ticket__footer">
              <div className="session-ticket__progress">
                <div className="progress-bar progress-bar--light" aria-hidden="true">
                  <span
                    style={{
                      width: `${state.totalStations ? Math.min(100, (state.completedCount / state.totalStations) * 100) : 0}%`,
                    }}
                  />
                </div>
                <span>
                  Собрано <b>{state.completedCount}</b> из {state.totalStations} кодов
                </span>
              </div>
              <span className="session-ticket__expires">
                <Clock3 size={14} /> Действует до {formatDateTimeFull(state.session.expiresAt)}
              </span>
            </div>
          </section>
        )}

        <section className="session-login" aria-label="Войти по коду с другого устройства">
          <div className="session-login__icon">
            <LogIn size={22} />
          </div>
          <h3>Войти по коду сессии</h3>
          <p>Уже начал на другом устройстве? Введи код или отсканируй QR.</p>

          {cameraMode ? (
            <div className="session-login__camera">
              <QrCamera
                active={open && cameraMode && !busy}
                onDecoded={handleDecoded}
                onError={(message) => setError(message)}
              />
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCameraMode(false)} disabled={busy}>
                <Keyboard size={16} /> Ввести код вручную
              </button>
            </div>
          ) : (
            <form className="session-login__form" onSubmit={submitLogin}>
              <label className="field">
                <span className="field-label">Код сессии</span>
                <input
                  className="input input--code"
                  value={loginCode}
                  onChange={(event) => {
                    setLoginCode(normalizeSessionInput(event.target.value));
                    if (error) setError(null);
                  }}
                  placeholder="SXXXXXXX"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  maxLength={8}
                  inputMode="text"
                  aria-invalid={Boolean(error)}
                  disabled={busy}
                />
              </label>
              <button type="submit" className="btn btn-primary btn-block" disabled={busy || loginCode.length !== 8}>
                {busy ? 'Проверяем код…' : 'Войти'} <ArrowRight size={17} />
              </button>
            </form>
          )}

          {error && (
            <div className="alert alert--error" role="alert">
              <TriangleAlert size={17} /> <span>{error}</span>
            </div>
          )}

          {!cameraMode && (
            <button
              type="button"
              className="btn btn-outline btn-block"
              onClick={() => {
                setError(null);
                setCameraMode(true);
              }}
              disabled={busy}
            >
              <Camera size={17} /> Сканировать QR-код сессии
            </button>
          )}

        </section>
      </div>
    </Modal>
  );
}
