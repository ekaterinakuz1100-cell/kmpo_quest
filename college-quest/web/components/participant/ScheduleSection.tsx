'use client';

import { useState } from 'react';
import { Maximize2, ScanLine } from 'lucide-react';
import { Modal } from '../ui/Modal';
import type { ScheduleContent } from '@/lib/types';

interface ScheduleSectionProps {
  schedule: ScheduleContent;
}

export function ScheduleSection({ schedule }: ScheduleSectionProps) {
  const [zoomOpen, setZoomOpen] = useState(false);
  const paragraphs = (schedule.text || '')
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);

  return (
    <section className="section schedule-section" id="schedule">
      <div className="schedule-section__pattern" aria-hidden="true" />
      <div className="schedule-section__num" aria-hidden="true">
        02
      </div>
      <div className="container schedule-section__inner">
        <div className="schedule-section__copy">
          <div className="section-kicker section-kicker--light">
            <span className="section-kicker__num">02</span>
            <span>Программа дня</span>
          </div>
          <h2 className="section-title section-title--light">{schedule.title}</h2>
          {schedule.caption && (
            <div className="schedule-section__caption">
              <ScanLine size={16} /> {schedule.caption}
            </div>
          )}
          {paragraphs.length > 0 && (
            <div className="schedule-section__text">
              {paragraphs.map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
            </div>
          )}
        </div>

        <div className="schedule-frame-wrap">
          <div className="schedule-frame">
            <span className="schedule-frame__pin schedule-frame__pin--left" aria-hidden="true" />
            <span className="schedule-frame__pin schedule-frame__pin--right" aria-hidden="true" />
            <button
              type="button"
              className="schedule-frame__button"
              onClick={() => setZoomOpen(true)}
              aria-label="Открыть расписание в полном размере"
            >
              <img src={schedule.imageUrl} alt={`${schedule.title}${schedule.caption ? ` — ${schedule.caption}` : ''}`} />
              <span className="schedule-frame__zoom">
                <Maximize2 size={17} /> Увеличить
              </span>
            </button>
            <div className="schedule-frame__footer">
              <span>{schedule.caption || schedule.title}</span>
              <span className="schedule-frame__mark">Колледж Президентской академии</span>
            </div>
          </div>
          <div className="schedule-section__sticker" aria-hidden="true">
            <span>Сохрани</span>
            <b>расписание</b>
            <span>дня</span>
          </div>
        </div>
      </div>

      <Modal
        open={zoomOpen}
        onClose={() => setZoomOpen(false)}
        size="xl"
        eyebrow="Программа дня"
        title={schedule.title}
        className="schedule-lightbox"
      >
        <div className="schedule-lightbox__image">
          <img src={schedule.imageUrl} alt={`${schedule.title}${schedule.caption ? ` — ${schedule.caption}` : ''}`} />
        </div>
        {schedule.caption && <p className="schedule-lightbox__caption">{schedule.caption}</p>}
        {paragraphs.length > 0 && (
          <div className="schedule-lightbox__text">
            {paragraphs.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </div>
        )}
      </Modal>
    </section>
  );
}
