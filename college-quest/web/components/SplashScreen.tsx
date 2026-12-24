'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowRight, LogIn, QrCode, Sparkles, Star } from 'lucide-react';

interface SplashScreenProps {
  onDone: () => void;
  onLogin: () => void;
}

/**
 * Полноэкранный стартовый экран с анимацией и фразой ТЗ.
 * Автоматически закрывается через несколько секунд; есть «Пропустить» и вход по коду сессии.
 */
export function SplashScreen({ onDone, onLogin }: SplashScreenProps) {
  const [closing, setClosing] = useState(false);
  const finishedRef = useRef(false);
  const onDoneRef = useRef(onDone);
  const onLoginRef = useRef(onLogin);
  onDoneRef.current = onDone;
  onLoginRef.current = onLogin;

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  useEffect(() => {
    const finish = (action: 'auto' | 'login') => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      setClosing(true);
      window.setTimeout(() => {
        onDoneRef.current();
        if (action === 'login') onLoginRef.current();
      }, 460);
    };
    const autoTimer = window.setTimeout(() => finish('auto'), 2900);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'Enter') finish('auto');
    };
    document.addEventListener('keydown', onKeyDown);
    (window as any).__cqFinishSplash = finish;
    return () => {
      window.clearTimeout(autoTimer);
      document.removeEventListener('keydown', onKeyDown);
      delete (window as any).__cqFinishSplash;
    };
  }, []);

  const finish = (action: 'auto' | 'login') => {
    const fn = (window as any).__cqFinishSplash as ((a: 'auto' | 'login') => void) | undefined;
    if (fn) fn(action);
  };

  return (
    <div
      className={`splash ${closing ? 'is-closing' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="Добро пожаловать в Колледж Президентской академии"
    >
      <div className="splash__pattern" aria-hidden="true" />
      <div className="splash__glow splash__glow--one" aria-hidden="true" />
      <div className="splash__glow splash__glow--two" aria-hidden="true" />
      <div className="splash__grid" aria-hidden="true" />

      <header className="splash__top">
        <img src="/brand/logo-white.webp" alt="Колледж Президентской академии" className="splash__logo" />
        <button type="button" className="splash__skip" onClick={() => finish('auto')}>
          Пропустить <ArrowRight size={16} />
        </button>
      </header>

      <main className="splash__content">
        <div className="splash__kicker">
          <span className="splash__kicker-line" />
          День открытых дверей
          <Sparkles size={15} />
        </div>

        <h1 className="splash__title" aria-label="Добро пожаловать в Колледж Президентской академии!">
          <span className="splash__line splash__line--one">Добро пожаловать</span>
          <span className="splash__line splash__line--two">в Колледж</span>
          <span className="splash__line splash__line--three">Президентской академии!</span>
        </h1>

        <div className="splash__sub">
          <span className="splash__sub-line" />
          <p>
            Собери <b>5 кодов</b> на станциях, узнай направления и забери мерч.
          </p>
        </div>

        <div className="splash__actions">
          <button type="button" className="btn btn-gold btn-lg" onClick={() => finish('auto')}>
            Начать маршрут <ArrowRight size={19} />
          </button>
          <button type="button" className="btn btn-splash-ghost btn-lg" onClick={() => finish('login')}>
            <LogIn size={18} /> Войти по коду сессии
          </button>
        </div>

        <div className="splash__tokens" aria-hidden="true">
          <span className="splash__token splash__token--1"><Star size={13} /> 01</span>
          <span className="splash__token splash__token--2"><QrCode size={13} /> 02</span>
          <span className="splash__token splash__token--3"><Star size={13} /> 03</span>
          <span className="splash__token splash__token--4"><Sparkles size={13} /> 04</span>
          <span className="splash__token splash__token--5"><Star size={13} /> 05</span>
        </div>

        <div className="splash__mascot" aria-hidden="true">
          <span className="splash__mascot-halo" />
          <img src="/brand/mascot-smile.webp" alt="" draggable={false} />
        </div>
      </main>

      <footer className="splash__footer">
        <span>Колледж Президентской академии</span>
        <span className="splash__footer-dot" />
        <span>Маршрут дня открытых дверей</span>
      </footer>
    </div>
  );
}
