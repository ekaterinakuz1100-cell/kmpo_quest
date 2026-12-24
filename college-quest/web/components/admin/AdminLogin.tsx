'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Eye,
  EyeOff,
  FileSpreadsheet,
  KeyRound,
  QrCode,
  TriangleAlert,
  UsersRound,
} from 'lucide-react';
import { api, getErrorMessage } from '@/lib/api';

export function AdminLogin() {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [showCode, setShowCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .staffMe()
      .then(() => {
        if (active) router.replace('/admin');
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [router]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!code.trim()) {
      setError('Введите специальный код входа');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.staffLogin(code);
      router.replace('/admin');
    } catch (err) {
      setError(getErrorMessage(err, 'Не удалось войти. Проверьте спецкод.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="admin-login">
      <aside className="admin-login__brand">
        <div className="admin-login__pattern" aria-hidden="true" />
        <div className="admin-login__glow" aria-hidden="true" />
        <div className="admin-login__brand-inner">
          <Link href="/" className="admin-login__logo-link" aria-label="На главную">
            <img src="/brand/logo-white.webp" alt="Колледж Президентской академии" className="admin-login__logo" />
          </Link>

          <div className="admin-login__hero">
            <div className="eyebrow eyebrow--gold">
              <span className="admin-login__eyebrow-dot" /> День открытых дверей
            </div>
            <h1>
              Панель
              <br />
              организатора
            </h1>
            <p>
              Всё для мероприятия в одном месте: коды станций с QR, прогресс участников, контент и итоговая аналитика.
            </p>
          </div>

          <ul className="admin-login__features">
            <li>
              <span><QrCode size={19} /></span>
              <div>
                <b>Коды станций за секунды</b>
                <small>QR и цифровой код для каждой станции</small>
              </div>
            </li>
            <li>
              <span><UsersRound size={19} /></span>
              <div>
                <b>Прогресс участника по коду</b>
                <small>Коды, прогресс и итоги в одном месте</small>
              </div>
            </li>
            <li>
              <span><BarChart3 size={19} /></span>
              <div>
                <b>Аналитика и Excel</b>
                <small>Наглядная аналитика и выгрузка в Excel</small>
              </div>
            </li>
          </ul>

          <div className="admin-login__brand-foot">
            <div className="admin-login__mascot">
              <img src="/brand/mascot-smile.webp" alt="" aria-hidden="true" />
            </div>
          </div>
        </div>
      </aside>

      <main className="admin-login__main">
        <div className="admin-login__top">
          <Link href="/" className="back-link">
            <ArrowLeft size={16} /> Вернуться к участнику
          </Link>
        </div>

        <div className="login-card">
          <div className="login-card__icon">
            <KeyRound size={27} />
          </div>
          <div className="eyebrow">Вход в панель</div>
          <h2>С возвращением!</h2>
          <p className="login-card__lead">Введите специальный код, который выдал администратор.</p>

          <form className="login-form" onSubmit={submit}>
            <label className="field">
              <span className="field-label">Специальный код</span>
              <div className="input-with-action">
                <input
                  className="input input--staff-code"
                  type={showCode ? 'text' : 'password'}
                  value={code}
                  onChange={(event) => {
                    setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 64));
                    if (error) setError(null);
                  }}
                  placeholder="ADM-XXXX-XXXX-XXXX"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  autoFocus
                  aria-invalid={Boolean(error)}
                  aria-describedby="staff-code-hint"
                  disabled={busy}
                />
                <button
                  type="button"
                  className="input-with-action__btn"
                  onClick={() => setShowCode((value) => !value)}
                  aria-label={showCode ? 'Скрыть код' : 'Показать код'}
                  tabIndex={-1}
                >
                  {showCode ? <EyeOff size={19} /> : <Eye size={19} />}
                </button>
              </div>
              <span id="staff-code-hint" className="field-hint">
                Выдаётся администратором
              </span>
            </label>

            {error && (
              <div className="alert alert--error" role="alert">
                <TriangleAlert size={18} /> <span>{error}</span>
              </div>
            )}

            <button type="submit" className="btn btn-primary btn-block btn-lg" disabled={busy || !code.trim()}>
              {busy ? 'Проверяем код…' : 'Войти в панель'} {!busy && <ArrowRight size={19} />}
            </button>
          </form>

        </div>

        <footer className="admin-login__footer">
          <span>Колледж Президентской академии</span>
          <span>·</span>
          <span>Панель организатора</span>
        </footer>
      </main>
    </div>
  );
}
