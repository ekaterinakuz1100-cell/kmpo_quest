'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  BookOpenText,
  CalendarCog,
  Download,
  LayoutDashboard,
  LogOut,
  Menu,
  QrCode,
  RefreshCw,
  Search,
  UserCog,
  X,
} from 'lucide-react';
import { ApiError, api, downloadAnalyticsExport, getErrorMessage } from '@/lib/api';
import type {
  Content,
  DashboardStats,
  HealthInfo,
  StaffUser,
  Station,
} from '@/lib/types';
import { roleLabel } from '@/lib/format';
import { OverviewTab } from './OverviewTab';
import { CodesTab } from './CodesTab';
import { ParticipantsTab } from './ParticipantsTab';
import { ContentTab } from './ContentTab';
import { StaffTab } from './StaffTab';
import { EventTab } from './EventTab';

export type AdminTabId = 'overview' | 'codes' | 'participants' | 'content' | 'staff' | 'event';
export type AdminToast = { kind: 'success' | 'error' | 'info'; message: string };

const TITLES: Record<AdminTabId, { title: string; subtitle: string }> = {
  overview: { title: 'Обзор мероприятия', subtitle: 'Главные цифры маршрута и статус системы' },
  codes: { title: 'Коды станций', subtitle: 'QR и цифровой код для каждой станции' },
  participants: { title: 'Прогресс участника', subtitle: 'Просмотр маршрута по коду сессии' },
  content: { title: 'Контент мероприятия', subtitle: 'Направления, программы, расписание, мерч и отзыв' },
  staff: { title: 'Команда организаторов', subtitle: 'Преподаватели и их постоянные спецкоды' },
  event: { title: 'Сроки и активность', subtitle: 'Даты мероприятия и автоудаление кодов сессий' },
};

const NAV_ITEMS: { id: AdminTabId; label: string; icon: typeof LayoutDashboard; adminOnly?: boolean }[] = [
  { id: 'overview', label: 'Обзор', icon: LayoutDashboard },
  { id: 'codes', label: 'Коды станций', icon: QrCode },
  { id: 'participants', label: 'Участники', icon: Search },
  { id: 'content', label: 'Контент', icon: BookOpenText, adminOnly: true },
  { id: 'staff', label: 'Команда', icon: UserCog, adminOnly: true },
  { id: 'event', label: 'Мероприятие', icon: CalendarCog, adminOnly: true },
];

export function AdminApp() {
  const router = useRouter();
  const [staff, setStaff] = useState<StaffUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [tab, setTab] = useState<AdminTabId>('overview');
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [stations, setStations] = useState<Station[]>([]);
  const [content, setContent] = useState<Content | null>(null);
  const [staffUsers, setStaffUsers] = useState<StaffUser[]>([]);
  const [dataLoading, setDataLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [toast, setToast] = useState<AdminToast | null>(null);

  const showToast = useCallback((kind: AdminToast['kind'], message: string) => {
    setToast({ kind, message });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    let active = true;
    api
      .staffMe()
      .then(({ user }) => {
        if (active) setStaff(user);
      })
      .catch((error) => {
        if (!active) return;
        if (error instanceof ApiError && error.status === 401) router.replace('/admin/login');
        else setToast({ kind: 'error', message: getErrorMessage(error, 'Не удалось проверить доступ') });
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [router]);

  const handleAuthError = useCallback(
    (error: unknown) => {
      if (error instanceof ApiError && error.status === 401) {
        router.replace('/admin/login');
        return true;
      }
      return false;
    },
    [router],
  );

  const loadData = useCallback(
    async (role: StaffUser['role'], silent = false) => {
      if (!silent) setDataLoading(true);
      try {
        const [nextStats, nextHealth, stationResponse] = await Promise.all([
          api.staffStats(),
          api.getHealth().catch(() => null),
          api.staffStations(),
        ]);
        setStats(nextStats);
        if (nextHealth) setHealth(nextHealth);
        setStations(stationResponse.stations);
        if (role === 'ADMIN') {
          const [nextContent, staffResponse] = await Promise.all([api.adminContent(), api.adminStaff()]);
          setContent(nextContent);
          setStaffUsers(staffResponse.users);
        }
      } catch (error) {
        if (!handleAuthError(error)) {
          showToast('error', getErrorMessage(error, 'Не удалось загрузить данные панели'));
        }
      } finally {
        setDataLoading(false);
        setRefreshing(false);
      }
    },
    [handleAuthError, showToast],
  );

  useEffect(() => {
    if (!staff) return;
    void loadData(staff.role);
  }, [staff, loadData]);

  useEffect(() => {
    if (!staff) return;
    const timer = window.setInterval(() => {
      api
        .getHealth()
        .then(setHealth)
        .catch(() => undefined);
    }, 20000);
    return () => window.clearInterval(timer);
  }, [staff]);

  useEffect(() => {
    if (staff?.role === 'TEACHER' && ['content', 'staff', 'event'].includes(tab)) {
      setTab('overview');
    }
  }, [staff, tab]);

  const refreshAll = useCallback(async () => {
    if (!staff) return;
    setRefreshing(true);
    await loadData(staff.role, true);
  }, [staff, loadData]);

  const refreshStats = useCallback(async () => {
    try {
      const [nextStats, nextHealth] = await Promise.all([api.staffStats(), api.getHealth().catch(() => null)]);
      setStats(nextStats);
      if (nextHealth) setHealth(nextHealth);
    } catch {
      // Необязательное обновление цифр: ошибки не мешают работе с кодами.
    }
  }, []);

  const refreshAdminData = useCallback(async () => {
    if (!staff || staff.role !== 'ADMIN') return;
    try {
      const [nextContent, nextStats] = await Promise.all([api.adminContent(), api.staffStats()]);
      setContent(nextContent);
      setStations(nextContent.stations);
      setStats(nextStats);
    } catch (error) {
      if (!handleAuthError(error)) showToast('error', getErrorMessage(error, 'Не удалось обновить данные'));
    }
  }, [staff, handleAuthError, showToast]);

  const refreshStaffUsers = useCallback(async () => {
    if (!staff || staff.role !== 'ADMIN') return;
    try {
      const response = await api.adminStaff();
      setStaffUsers(response.users);
    } catch (error) {
      if (!handleAuthError(error)) showToast('error', getErrorMessage(error, 'Не удалось обновить команду'));
    }
  }, [staff, handleAuthError, showToast]);

  const handleExport = useCallback(async () => {
    setExporting(true);
    try {
      const result = await downloadAnalyticsExport();
      showToast('success', `Excel-файл готов: ${result.filename}`);
    } catch (error) {
      if (!handleAuthError(error)) showToast('error', getErrorMessage(error, 'Не удалось скачать Excel'));
    } finally {
      setExporting(false);
    }
  }, [handleAuthError, showToast]);

  const handleSync = useCallback(async () => {
    setSyncing(true);
    try {
      await api.adminSync();
      await refreshStats();
      const nextHealth = await api.getHealth();
      setHealth(nextHealth);
      showToast(
        'success',
        nextHealth.db === 'online' ? 'Синхронизация выполнена: PostgreSQL доступна, архив сверен.' : 'PostgreSQL пока недоступна — данные продолжают сохраняться в архив.',
      );
    } catch (error) {
      if (!handleAuthError(error)) showToast('error', getErrorMessage(error, 'Не удалось выполнить синхронизацию'));
    } finally {
      setSyncing(false);
    }
  }, [handleAuthError, refreshStats, showToast]);

  const logout = async () => {
    try {
      await api.staffLogout();
    } catch {
      // даже при ошибке отправки запроса cookie будет очищена на клиенте переходом на страницу входа
    }
    router.replace('/admin/login');
  };

  const navigate = (next: AdminTabId) => {
    setTab(next);
    setMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (checking || !staff) {
    return (
      <div className="admin-loading" role="status" aria-live="polite">
        <img src="/brand/logo-blue.webp" alt="Колледж Президентской академии" />
        <div className="spinner" aria-hidden="true" />
        <p>Проверяем доступ к панели…</p>
      </div>
    );
  }

  const isAdmin = staff.role === 'ADMIN';
  const visibleNav = NAV_ITEMS.filter((item) => !item.adminOnly || isAdmin);
  const titleInfo = TITLES[tab];
  const dbOnline = health?.db === 'online';

  return (
    <div className="admin-shell">
      <aside className={`admin-sidebar ${menuOpen ? 'is-open' : ''}`}>
        <div className="admin-sidebar__pattern" aria-hidden="true" />
        <div className="admin-sidebar__head">
          <a href="/" className="admin-sidebar__brand" aria-label="Колледж Президентской академии — на главную">
            <img src="/brand/logo-white.webp" alt="Колледж Президентской академии" />
          </a>
          <button type="button" className="icon-btn admin-sidebar__close" onClick={() => setMenuOpen(false)} aria-label="Закрыть меню">
            <X size={22} />
          </button>
          <div className="admin-sidebar__kicker">Панель организатора</div>
          <div className="admin-sidebar__event">{stats?.eventTitle || 'День открытых дверей'}</div>
        </div>

        <nav className="admin-nav" aria-label="Разделы панели">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                className={`admin-nav__item ${tab === item.id ? 'is-active' : ''}`}
                onClick={() => navigate(item.id)}
                aria-current={tab === item.id ? 'page' : undefined}
              >
                <Icon size={19} />
                <span>{item.label}</span>
                {item.id === 'codes' && stats && stats.activeCodes > 0 && (
                  <span className="admin-nav__badge">{stats.activeCodes}</span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="admin-sidebar__user">
          <div className="admin-sidebar__avatar">{staff.role === 'ADMIN' ? 'А' : 'П'}</div>
          <div className="admin-sidebar__user-info">
            <b>{staff.label || roleLabel(staff.role)}</b>
            <span className={`role-badge role-badge--${staff.role === 'ADMIN' ? 'admin' : 'teacher'}`}>{roleLabel(staff.role)}</span>
          </div>
          <button type="button" className="admin-sidebar__logout" onClick={() => void logout()} aria-label="Выйти из панели" title="Выйти из панели">
            <LogOut size={18} />
          </button>
        </div>
      </aside>

      {menuOpen && <button type="button" className="admin-sidebar-backdrop" aria-label="Закрыть меню" onClick={() => setMenuOpen(false)} />}

      <div className="admin-main">
        <header className="admin-topbar">
          <div className="admin-topbar__left">
            <button type="button" className="icon-btn admin-menu-btn" onClick={() => setMenuOpen(true)} aria-label="Открыть меню">
              <Menu size={22} />
            </button>
            <div>
              <h1>{titleInfo.title}</h1>
              <p>{titleInfo.subtitle}</p>
            </div>
          </div>
          <div className="admin-topbar__actions">
            <span className={`db-pill ${dbOnline ? 'is-online' : 'is-archive'}`} title={dbOnline ? 'Данные сохраняются в PostgreSQL и дублируются в архив' : 'PostgreSQL недоступна — записи идут в локальный архив и синхронизируются при восстановлении'}>
              <span className="db-pill__dot" />
              {dbOnline ? 'БД онлайн' : 'Архивный режим'}
            </span>
            <button
              type="button"
              className="btn btn-outline btn-sm admin-refresh-btn"
              onClick={() => void refreshAll()}
              disabled={refreshing || dataLoading}
            >
              <RefreshCw size={16} className={refreshing ? 'spin' : ''} />
              <span>Обновить</span>
            </button>
            {isAdmin && (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleExport()} disabled={exporting}>
                <Download size={16} /> {exporting ? 'Формируем…' : 'Скачать Excel'}
              </button>
            )}
          </div>
        </header>

        <main className="admin-content">
          {dataLoading && !stats ? (
            <div className="admin-content__loading">
              <div className="spinner" aria-hidden="true" />
              <p>Загружаем данные панели…</p>
            </div>
          ) : (
            <>
              {tab === 'overview' && (
                <OverviewTab
                  stats={stats}
                  health={health}
                  staff={staff}
                  onNavigate={navigate}
                  onExport={() => void handleExport()}
                  exporting={exporting}
                  onSync={() => void handleSync()}
                  syncing={syncing}
                />
              )}
              {tab === 'codes' && (
                <CodesTab
                  stations={stations}
                  onStatsRefresh={() => void refreshStats()}
                  onToast={showToast}
                />
              )}
              {tab === 'participants' && <ParticipantsTab stations={stations} />}
              {tab === 'content' && isAdmin && content && (
                <ContentTab content={content} onChanged={refreshAdminData} onToast={showToast} />
              )}
              {tab === 'staff' && isAdmin && (
                <StaffTab users={staffUsers} onChanged={refreshStaffUsers} onToast={showToast} />
              )}
              {tab === 'event' && isAdmin && content && (
                <EventTab event={content.event} onChanged={refreshAdminData} onToast={showToast} />
              )}
            </>
          )}
        </main>
      </div>

      {toast && (
        <div className={`toast toast--${toast.kind} admin-toast`} role="status" aria-live="polite">
          <span>{toast.message}</span>
          <button type="button" className="toast__close" aria-label="Закрыть уведомление" onClick={() => setToast(null)}>
            <X size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
