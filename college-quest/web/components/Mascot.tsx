'use client';

import { useEffect, useState } from 'react';

const DEFAULT_MESSAGES = [
  'Привет! Рад видеть тебя в колледже!',
  'Начни с официальной части — там будет интересно.',
  'Загляни в расписание, чтобы ничего не пропустить.',
  'Собрал все пять? Покажи экран на информационной стойке в холле.',
];

interface MascotProps {
  messages?: string[];
  className?: string;
  compact?: boolean;
  tone?: 'light' | 'dark';
}

/**
 * Интерактивный маскот: официальный персонаж из фирменного набора колледжа.
 * По нажатию подсказывает следующий совет по маршруту.
 */
export function Mascot({ messages = DEFAULT_MESSAGES, className = '', compact = false, tone = 'light' }: MascotProps) {
  const [index, setIndex] = useState(0);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    setIndex(0);
  }, [messages]);

  const handleClick = () => {
    setOpen(true);
    setIndex((current) => (current + 1) % messages.length);
  };

  return (
    <div className={`mascot mascot--${tone} ${compact ? 'mascot--compact' : ''} ${className}`}>
      {open && (
        <div className="mascot__bubble" role="status">
          <span>{messages[index] ?? messages[0]}</span>
          <button
            type="button"
            className="mascot__bubble-close"
            aria-label="Скрыть подсказку"
            onClick={(event) => {
              event.stopPropagation();
              setOpen(false);
            }}
          >
            ×
          </button>
        </div>
      )}
      <button type="button" className="mascot__button" onClick={handleClick} aria-label="Маскот колледжа: показать следующий совет">
        <span className="mascot__halo" aria-hidden="true" />
        <img src="/brand/mascot-smile.webp" alt="Маскот колледжа" className="mascot__img" draggable={false} />
      </button>
    </div>
  );
}
