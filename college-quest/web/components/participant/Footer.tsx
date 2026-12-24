import { ArrowUpRight, LockKeyhole } from 'lucide-react';

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="site-footer__pattern" aria-hidden="true" />
      <div className="container site-footer__inner">
        <div className="site-footer__brand">
          <img src="/brand/logo-white.webp" alt="Колледж Президентской академии" className="site-footer__logo" />
          <p>Твой первый шаг к профессии. Управление, ответственность, системное мышление.</p>
        </div>

        <div className="site-footer__col">
          <h3>На странице</h3>
          <a href="#programs">Направления и программы</a>
          <a href="#schedule">Расписание мероприятия</a>
          <a href="#quest">Маршрут и мерч</a>
          <a href="#feedback">Оставить отзыв</a>
        </div>

        <div className="site-footer__col">
          <h3>Организаторам</h3>
          <a href="/admin/login">
            <LockKeyhole size={15} /> Панель организатора <ArrowUpRight size={14} />
          </a>
        </div>
      </div>

      <div className="container site-footer__bottom">
        <span>© {new Date().getFullYear()} Колледж Президентской академии</span>
        <span>День открытых дверей · Маршрут будущего</span>
      </div>
    </footer>
  );
}
