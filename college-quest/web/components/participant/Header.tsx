'use client';

import { LockKeyhole, QrCode } from 'lucide-react';

interface HeaderProps {
  onOpenPassport: () => void;
  completedCount: number;
  totalStations: number;
}

export function Header({ onOpenPassport, completedCount, totalStations }: HeaderProps) {
  return (
    <header className="site-header">
      <div className="container site-header__inner">
        <a href="#top" className="brand" aria-label="Колледж Президентской академии — на главную">
          <img src="/brand/logo-blue.webp" alt="Колледж Президентской академии" className="brand__logo" width={96} height={56} />
          <span className="brand__divider" aria-hidden="true" />
          <span className="brand__event">
            <span>День открытых</span>
            <span>дверей</span>
          </span>
        </a>

        <nav className="site-nav" aria-label="Разделы страницы">
          <a href="#programs">Направления</a>
          <a href="#schedule">Расписание</a>
          <a href="#quest">Маршрут и мерч</a>
          <a href="#feedback">Отзыв</a>
        </nav>

        <div className="site-header__actions">
          <button type="button" className="btn btn-outline btn-sm header-passport-btn" onClick={onOpenPassport}>
            <QrCode size={17} />
            <span>Мой код</span>
            <span className="header-passport-btn__count">
              {completedCount}/{totalStations}
            </span>
          </button>
          <a href="/admin/login" className="header-admin" aria-label="Панель организатора">
            <LockKeyhole size={16} />
            <span>Организаторам</span>
          </a>
        </div>
      </div>
    </header>
  );
}
