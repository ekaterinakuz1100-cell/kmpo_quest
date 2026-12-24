'use client';

import { ArrowUpRight, MapPin, MessageSquareHeart, Quote, Star } from 'lucide-react';
import type { FeedbackBlock } from '@/lib/types';

interface FeedbackSectionProps {
  feedback: FeedbackBlock;
}

export function FeedbackSection({ feedback }: FeedbackSectionProps) {
  const link = /^https?:\/\//i.test(feedback.link || '') ? feedback.link : '#';
  return (
    <section className="section feedback-section" id="feedback">
      <div className="container">
        <div className="feedback-card">
          <div className="feedback-card__pattern" aria-hidden="true" />
          <div className="feedback-card__quote" aria-hidden="true">
            <Quote size={96} fill="currentColor" strokeWidth={0} />
          </div>

          <div className="feedback-card__main">
            <div className="section-kicker section-kicker--light">
              <span className="section-kicker__num">04</span>
              <span>{feedback.eyebrow || 'Обратная связь'}</span>
            </div>
            <h2 className="section-title section-title--light">{feedback.title}</h2>
            {feedback.text && <p className="feedback-card__text">{feedback.text}</p>}

            <div className="feedback-card__stars" aria-label="Пять звёзд">
              {[0, 1, 2, 3, 4].map((star) => (
                <span key={star} className="feedback-card__star">
                  <Star size={18} fill="currentColor" strokeWidth={0} />
                </span>
              ))}
              <span>Нам важно твоё мнение</span>
            </div>

            <div className="feedback-card__actions">
              <a href={link} target="_blank" rel="noopener noreferrer" className="btn btn-gold btn-lg">
                <MapPin size={19} /> {feedback.buttonLabel || 'Оставить отзыв на Яндекс Картах'}
                <ArrowUpRight size={18} />
              </a>
              {feedback.note && <span className="feedback-card__note">{feedback.note}</span>}
            </div>
          </div>

          <div className="feedback-card__visual" aria-hidden="true">
            <div className="feedback-card__pin">
              <MapPin size={46} strokeWidth={1.5} />
              <span className="feedback-card__pin-pulse" />
              <span className="feedback-card__pin-pulse feedback-card__pin-pulse--two" />
            </div>
            <div className="feedback-card__bubble">
              <MessageSquareHeart size={20} />
              <span>
                Спасибо,
                <br />
                что был с нами!
              </span>
            </div>
            <span className="feedback-card__route" />
            <span className="feedback-card__route-dot feedback-card__route-dot--one" />
            <span className="feedback-card__route-dot feedback-card__route-dot--two" />
          </div>
        </div>
      </div>
    </section>
  );
}
