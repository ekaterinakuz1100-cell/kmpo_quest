'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, TriangleAlert, X } from 'lucide-react';
import { ApiError, api, getErrorMessage } from '@/lib/api';
import type { CompleteResponse, Content, ParticipantState, Station } from '@/lib/types';
import { SplashScreen } from './SplashScreen';
import { SessionModal } from './SessionModal';
import { ScannerModal } from './ScannerModal';
import { Header } from './participant/Header';
import { Hero } from './participant/Hero';
import { ProgramsSection } from './participant/ProgramsSection';
import { ScheduleSection } from './participant/ScheduleSection';
import { MerchSection } from './participant/MerchSection';
import { FeedbackSection } from './participant/FeedbackSection';
import { Footer } from './participant/Footer';

interface ToastState {
  kind: 'success' | 'error' | 'info';
  message: string;
}

/**
 * Корневой клиентский компонент участника.
 * Сценарий: контент → GET /me (cookie) → при отсутствии сессии POST /session (автокод)
 * → прогресс и станции → действия. Вход по коду подтягивает существующую сессию без создания новой.
 */
export function ParticipantApp() {
  const [content, setContent] = useState<Content | null>(null);
  const [state, setState] = useState<ParticipantState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [splashVisible, setSplashVisible] = useState(true);
  const [passportOpen, setPassportOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const stateRef = useRef<ParticipantState | null>(null);
  stateRef.current = state;

  const loadInitial = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const nextContent = await api.getContent();
      setContent(nextContent);

      let participant: ParticipantState | null = null;
      try {
        participant = await api.getMe();
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        if (error.code === 'NO_SESSION' || error.code === 'SESSION_INVALID') {
          if (nextContent.event.isActive) {
            try {
              participant = await api.createSession();
            } catch (createError) {
              if (createError instanceof ApiError && createError.code === 'EVENT_INACTIVE') {
                setContent((prev) =>
                  prev ? { ...prev, event: { ...prev.event, isActive: false } } : prev,
                );
                participant = null;
              } else if (createError instanceof ApiError && createError.code === 'SESSION_CUTOFF') {
                // До следующего мероприятия менее 12 часов — новые коды сессий не выдаются.
                setContent((prev) =>
                  prev ? { ...prev, event: { ...prev.event, isActive: false } } : prev,
                );
                participant = null;
              } else {
                throw createError;
              }
            }
          }
        } else {
          throw error;
        }
      }

      setState(participant);
      if (participant) {
        try {
          window.localStorage.setItem('cq_session_code', participant.session.code);
        } catch {
          // cookie — основной способ продолжить сессию; localStorage лишь дублирует код.
        }
        void api.appOpen();
      }
    } catch (error) {
      setLoadError(getErrorMessage(error, 'Не удалось загрузить приложение. Попробуйте ещё раз.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  // При возврате на вкладку подтягиваем прогресс и контент: например, после перехода в ВК/MAX
  // этап уже мог быть засчитан сервером, а администратор — изменить расписание.
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      api
        .getContent()
        .then((nextContent) => {
          setContent(nextContent);
          const current = stateRef.current;
          if (current && !nextContent.event.isActive) {
            setState({ ...current, event: { ...current.event, isActive: false } });
          }
        })
        .catch(() => undefined);
      if (stateRef.current) {
        api
          .getMe()
          .then((fresh) => setState(fresh))
          .catch(() => undefined);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const eventActive = Boolean(content?.event.isActive) && (state?.event.isActive ?? true);

  const openScanner = () => {
    if (!stateRef.current) {
      setPassportOpen(true);
      return;
    }
    if (!eventActive) {
      setToast({ kind: 'info', message: 'Приём кодов приостановлен.' });
      return;
    }
    setScannerOpen(true);
  };

  const handleComplete = async (code: string, method: 'qr' | 'manual'): Promise<CompleteResponse> => {
    const response = await api.completeCode(code, method);
    setState(response.state);
    try {
      window.localStorage.setItem('cq_session_code', response.state.session.code);
    } catch {
      // ignore
    }
    return response;
  };

  const handleLinkClick = (station: Station) => {
    const current = stateRef.current;
    if (!current || !eventActive) return;
    api
      .completeLink(station.slug)
      .then((response) => {
        if (response.state) setState(response.state);
      })
      .catch((error) => {
        setToast({
          kind: 'error',
          message:
            error instanceof ApiError && error.code === 'EVENT_INACTIVE'
              ? 'Мероприятие приостановлено — переход не засчитан.'
              : 'Не получилось засчитать переход. Попробуй открыть ссылку ещё раз.',
        });
      });
  };

  const handleLoggedIn = (nextState: ParticipantState) => {
    setState(nextState);
    setToast({ kind: 'success', message: 'Прогресс загружен. Продолжай маршрут!' });
    if (!content?.event.isActive) {
      // вход по коду может открыть сессию, даже если новые коды уже не выдаются;
      // сервер вернёт актуальный флаг мероприятия в state.event.
    }
  };

  return (
    <div className="participant-root">
      {splashVisible && (
        <SplashScreen
          onDone={() => setSplashVisible(false)}
          onLogin={() => setPassportOpen(true)}
        />
      )}

      {loading ? (
        <div className="app-loading" role="status" aria-live="polite">
          <img src="/brand/logo-blue.webp" alt="Колледж Президентской академии" className="app-loading__logo" />
          <div className="app-loading__spinner" aria-hidden="true" />
          <p>Открываем твой маршрут…</p>
        </div>
      ) : loadError || !content ? (
        <div className="app-error">
          <img src="/brand/logo-blue.webp" alt="Колледж Президентской академии" className="app-error__logo" />
          <div className="app-error__icon">
            <TriangleAlert size={28} />
          </div>
          <h1>Не получилось открыть приложение</h1>
          <p>{loadError || 'Сервер временно недоступен. Попробуйте обновить страницу.'}</p>
          <button type="button" className="btn btn-primary btn-lg" onClick={() => void loadInitial()}>
            <RefreshCw size={18} /> Попробовать снова
          </button>
          <a href="/admin/login" className="app-error__link">
            Панель организатора
          </a>
        </div>
      ) : (
        <>
          <a href="#programs" className="skip-link">
            Перейти к содержанию
          </a>
          <Header
            onOpenPassport={() => setPassportOpen(true)}
            completedCount={state?.completedCount ?? 0}
            totalStations={state?.totalStations ?? content.stations.length}
          />

          <main>
            <Hero
              content={content}
              state={state}
              onOpenPassport={() => setPassportOpen(true)}
              onScan={openScanner}
            />
            <ProgramsSection directions={content.directions} />
            <ScheduleSection schedule={content.schedule} />
            <MerchSection
              content={content}
              state={state}
              onScan={openScanner}
              onLinkClick={handleLinkClick}
              onOpenPassport={() => setPassportOpen(true)}
            />
            <FeedbackSection feedback={content.feedback} />
          </main>
          <Footer />

          <SessionModal
            open={passportOpen}
            onClose={() => setPassportOpen(false)}
            state={state}
            onLoggedIn={handleLoggedIn}
          />
          <ScannerModal
            open={scannerOpen}
            onClose={() => setScannerOpen(false)}
            onComplete={handleComplete}
          />

          {toast && (
            <div className={`toast toast--${toast.kind}`} role="status" aria-live="polite">
              <span>{toast.message}</span>
              <button type="button" className="toast__close" aria-label="Закрыть уведомление" onClick={() => setToast(null)}>
                <X size={16} />
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
