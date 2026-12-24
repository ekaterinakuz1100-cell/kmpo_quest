'use client';

import {
  ArrowRight,
  BookOpenText,
  CheckCircle2,
  CircleAlert,
  Download,
  QrCode,
  RefreshCw,
  Search,
  ShieldCheck,
  Trophy,
  UsersRound,
  WifiOff,
} from 'lucide-react';
import { StationIcon } from '../StationIcon';
import {
  formatDateTimeFull,
  formatNumber,
  formatShortDate,
  pluralRu,
} from '@/lib/format';
import type { DashboardStats, HealthInfo, StaffUser } from '@/lib/types';
import type { AdminTabId } from './AdminApp';

interface OverviewTabProps {
  stats: DashboardStats | null;
  health: HealthInfo | null;
  staff: StaffUser;
  onNavigate: (tab: AdminTabId) => void;
  onExport: () => void;
  exporting: boolean;
  onSync: () => void;
  syncing: boolean;
}

const SLUG_ICONS: Record<string, string> = {
  official: 'star',
  'workshop-1': 'sparkles',
  'workshop-2': 'flask',
  vk: 'vk',
  max: 'max',
};

export function OverviewTab({ stats, health, staff, onNavigate, onExport, exporting, onSync, syncing }: OverviewTabProps) {
  const isAdmin = staff.role === 'ADMIN';
  const registered = stats?.registered ?? 0;
  const dbOnline = health?.db === 'online';

  const cards = [
    {
      label: 'Зарегистрировано',
      value: stats ? formatNumber(stats.registered) : '—',
      hint: 'уникальных кодов сессий',
      icon: UsersRound,
      tone: 'blue',
    },
    {
      label: 'Прошли все 5 этапов',
      value: stats ? formatNumber(stats.completedAll) : '—',
      hint: stats ? `${stats.conversionPercent}% от участников` : 'полный маршрут',
      icon: Trophy,
      tone: 'crimson',
    },
    {
      label: 'Прохождений этапов',
      value: stats ? formatNumber(stats.totalCompletions) : '—',
      hint: 'суммарно по всем станциям',
      icon: CheckCircle2,
      tone: 'gold',
    },
    {
      label: 'Активные коды',
      value: stats ? formatNumber(stats.activeCodes) : '—',
      hint: 'действуют прямо сейчас',
      icon: QrCode,
      tone: 'navy',
    },
  ];

  return (
    <div className="overview">
      <section className="overview-hero">
        <div className="overview-hero__copy">
          <div className="eyebrow">Сводка на {formatShortDate(stats?.generatedAt || new Date().toISOString(), true)}</div>
          <h2>{stats?.eventTitle || 'День открытых дверей'}</h2>
          <p>
            Следите за маршрутом в реальном времени: число участников, прохождение каждого этапа и активные коды станций.
            Данные обновляются по кнопке «Обновить».
          </p>
          <div className="overview-hero__actions">
            <button type="button" className="btn btn-primary" onClick={() => onNavigate('codes')}>
              <QrCode size={18} /> Сгенерировать код <ArrowRight size={17} />
            </button>
            <button type="button" className="btn btn-outline" onClick={() => onNavigate('participants')}>
              <Search size={18} /> Найти участника
            </button>
            {isAdmin && (
              <button type="button" className="btn btn-outline" onClick={onExport} disabled={exporting}>
                <Download size={18} /> {exporting ? 'Формируем…' : 'Скачать Excel'}
              </button>
            )}
          </div>
        </div>
        <div className="overview-hero__gift" aria-hidden="true">
          <span className="overview-hero__gift-num">{stats?.completedAll ?? 0}</span>
          <span>участников уже прошли весь маршрут</span>
          <div className="overview-hero__gift-rings">
            <i /> <i /> <i /> <i /> <i />
          </div>
        </div>
      </section>

      <section className="stat-grid" aria-label="Ключевые показатели">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <article className={`stat-card stat-card--${card.tone}`} key={card.label}>
              <div className="stat-card__icon">
                <Icon size={22} />
              </div>
              <div className="stat-card__body">
                <span>{card.label}</span>
                <b>{card.value}</b>
                <small>{card.hint}</small>
              </div>
            </article>
          );
        })}
      </section>

      <div className="overview-grid">
        <section className="admin-card overview-stages">
          <div className="admin-card__head">
            <div>
              <div className="eyebrow">Воронка маршрута</div>
              <h3>Прохождение по станциям</h3>
            </div>
            <span className="admin-card__note">от числа зарегистрированных</span>
          </div>

          {!stats || stats.stations.length === 0 ? (
            <div className="admin-empty">Пока нет данных о станциях</div>
          ) : (
            <div className="overview-stations">
              {stats.stations.map((station, index) => (
                <div className="overview-station" key={station.id}>
                  <div className="overview-station__head">
                    <div className="overview-station__name">
                      <span className="overview-station__icon">
                        <StationIcon icon={SLUG_ICONS[station.slug] || 'star'} size={19} />
                      </span>
                      <div>
                        <b>{station.name}</b>
                        <small>
                          {station.type === 'CODE' ? 'QR / цифровой код' : 'Переход по ссылке'} · этап {index + 1}
                        </small>
                      </div>
                    </div>
                    <div className="overview-station__numbers">
                      <b>{formatNumber(station.completed)}</b>
                      <span>{pluralRu(station.completed, 'участник', 'участника', 'участников')}</span>
                    </div>
                  </div>
                  <div className="overview-station__bar-row">
                    <div className="progress-bar" aria-hidden="true">
                      <span style={{ width: `${Math.min(100, station.percent)}%` }} />
                    </div>
                    <span className="overview-station__percent">{station.percent}%</span>
                  </div>
                  <div className="overview-station__meta">
                    {station.type === 'CODE' ? (
                      <>
                        <span>Вводов кодов: <b>{formatNumber(station.enteredCodes)}</b></span>
                        <span>Уникальных кодов: <b>{formatNumber(station.uniqueCodesUsed)}</b></span>
                      </>
                    ) : (
                      <span>Переходов по ссылке: <b>{formatNumber(station.completed)}</b></span>
                    )}
                    {registered > 0 && station.completed < registered && (
                      <span>Не прошли: <b>{formatNumber(registered - station.completed)}</b></span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="overview-funnel-foot">
            <div>
              <span>Полный маршрут</span>
              <b>{stats?.completedAll ?? 0} из {registered}</b>
            </div>
            <div className="progress-bar progress-bar--gold" aria-hidden="true">
              <span style={{ width: `${Math.min(100, stats?.conversionPercent ?? 0)}%` }} />
            </div>
            <span>{stats?.conversionPercent ?? 0}%</span>
          </div>
        </section>

        <div className="overview-side">
          <section className="admin-card overview-system">
            <div className="admin-card__head">
              <div>
                <div className="eyebrow">Надёжность</div>
                <h3>Данные и синхронизация</h3>
              </div>
              <span className={`db-pill ${dbOnline ? 'is-online' : 'is-archive'}`}>
                <span className="db-pill__dot" /> {dbOnline ? 'PostgreSQL' : 'Архив'}
              </span>
            </div>

            <div className={`system-banner ${dbOnline ? 'system-banner--ok' : 'system-banner--warn'}`}>
              {dbOnline ? <ShieldCheck size={21} /> : <WifiOff size={21} />}
              <div>
                <b>{dbOnline ? 'База данных доступна' : 'Работаем из локального архива'}</b>
                <p>
                  {dbOnline
                    ? 'Записи сохраняются в PostgreSQL и дублируются в архив. При потере связи приложение продолжит работать.'
                    : 'Новые коды, прогресс и удаления сохраняются в архив и автоматически синхронизируются после восстановления PostgreSQL.'}
                </p>
              </div>
            </div>

            <dl className="system-facts">
              <div>
                <dt>Последняя синхронизация</dt>
                <dd>{health?.lastSyncAt ? formatDateTimeFull(health.lastSyncAt) : 'ещё не выполнялась'}</dd>
              </div>
              <div>
                <dt>Фоновая очистка</dt>
                <dd>{health?.lastCleanupAt ? formatDateTimeFull(health.lastCleanupAt) : 'запустится по расписанию'}</dd>
              </div>
              <div>
                <dt>Конфликты при синхронизации</dt>
                <dd>{health ? health.lastSyncConflicts : '—'}</dd>
              </div>
              <div>
                <dt>Заходов в приложение</dt>
                <dd>{stats ? formatNumber(stats.appOpens) : '—'}</dd>
              </div>
              <div>
                <dt>Неудачных попыток ввода кодов</dt>
                <dd>{stats ? formatNumber(stats.failedCodeAttempts) : '—'}</dd>
              </div>
            </dl>

            {isAdmin && (
              <button type="button" className="btn btn-outline btn-block" onClick={onSync} disabled={syncing}>
                <RefreshCw size={16} className={syncing ? 'spin' : ''} /> {syncing ? 'Синхронизируем…' : 'Сверить архив и БД сейчас'}
              </button>
            )}
          </section>

          {isAdmin && (
            <section className="admin-card overview-quick">
              <div className="admin-card__head">
                <div>
                  <div className="eyebrow">Быстрые действия</div>
                  <h3>Что ещё можно сделать</h3>
                </div>
              </div>
              <button type="button" className="quick-link" onClick={() => onNavigate('content')}>
                <span className="quick-link__icon"><BookOpenText size={20} /></span>
                <span>
                  <b>Обновить контент</b>
                  <small>Программы, расписание, мерч и отзыв</small>
                </span>
                <ArrowRight size={17} />
              </button>
              <button type="button" className="quick-link" onClick={() => onNavigate('event')}>
                <span className="quick-link__icon"><CircleAlert size={20} /></span>
                <span>
                  <b>Сроки мероприятия</b>
                  <small>Дата следующего события и активность</small>
                </span>
                <ArrowRight size={17} />
              </button>
              <button type="button" className="quick-link" onClick={() => onNavigate('staff')}>
                <span className="quick-link__icon"><UsersRound size={20} /></span>
                <span>
                  <b>Команда организаторов</b>
                  <small>Создать преподавателя или отозвать доступ</small>
                </span>
                <ArrowRight size={17} />
              </button>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
