'use client';

import { useEffect, useState } from 'react';
import {
  Banknote,
  BriefcaseBusiness,
  ChevronDown,
  Clock3,
  Cpu,
  GraduationCap,
  Landmark,
  Scale,
  WalletCards,
} from 'lucide-react';
import {
  formatNumber,
  formatPrice,
  pluralRu,
} from '@/lib/format';
import type { Direction, Program } from '@/lib/types';

interface ProgramsSectionProps {
  directions: Direction[];
}

const DIRECTION_ICONS = [WalletCards, Scale, Cpu];
const DIRECTION_NUMBERS = ['01', '02', '03'];

function DirectionProgramCard({
  program,
  open,
  onToggle,
}: {
  program: Program;
  open: boolean;
  onToggle: () => void;
}) {
  const panelId = `program-panel-${program.id}`;
  const hasAfter11 =
    Boolean(program.duration11) || program.budget11 !== null || program.paid11 !== null;
  const extraProfessions = (program.extraQualification || '')
    .split('|')
    .map((item) => item.trim())
    .filter(Boolean);

  return (
    <div className={`program ${open ? 'is-open' : ''}`}>
      <button
        type="button"
        className="program__toggle"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
      >
        <span className="program__code">{program.code}</span>
        <span className="program__title">{program.title}</span>
        <span className="program__chevron" aria-hidden="true">
          <ChevronDown size={19} />
        </span>
      </button>

      {open && (
        <div className="program__panel" id={panelId}>
          <div className="program__intro">
            <div className="program__fact">
              <span className="program__fact-label">
                <GraduationCap size={15} /> Квалификация
              </span>
              <strong>{program.qualification}</strong>
            </div>

            {extraProfessions.length > 0 && (
              <div className="program__fact">
                <span className="program__fact-label">
                  <BriefcaseBusiness size={15} /> Дополнительно присваивается рабочая профессия
                </span>
                <div className="program__tags">
                  {extraProfessions.map((item) => (
                    <span className="program__tag" key={item}>
                      {item}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="program__study-grid">
            {(program.duration9 || program.budget9 !== null || program.paid9 !== null) && (
              <div className="study-card">
                <div className="study-card__head">
                  <span className="study-card__label">После 9 класса</span>
                  {program.duration9 && (
                    <span className="study-card__duration">
                      <Clock3 size={14} /> {program.duration9}
                    </span>
                  )}
                </div>
                <div className="study-card__places">
                  <div className="study-card__place">
                    <span>
                      <Banknote size={15} /> Бюджет
                    </span>
                    <b>{program.budget9 === null ? '—' : formatNumber(program.budget9)}</b>
                  </div>
                  <div className="study-card__place">
                    <span>
                      <WalletCards size={15} /> Платно
                    </span>
                    <b>{program.paid9 === null ? '—' : formatNumber(program.paid9)}</b>
                  </div>
                </div>
              </div>
            )}

            {hasAfter11 && (
              <div className="study-card study-card--alt">
                <div className="study-card__head">
                  <span className="study-card__label">После 11 класса</span>
                  {program.duration11 && (
                    <span className="study-card__duration">
                      <Clock3 size={14} /> {program.duration11}
                    </span>
                  )}
                </div>
                <div className="study-card__places">
                  {program.budget11 !== null && (
                    <div className="study-card__place">
                      <span>
                        <Banknote size={15} /> Бюджет
                      </span>
                      <b>{formatNumber(program.budget11)}</b>
                    </div>
                  )}
                  {program.paid11 !== null && (
                    <div className="study-card__place">
                      <span>
                        <WalletCards size={15} /> Платно
                      </span>
                      <b>{formatNumber(program.paid11)}</b>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {program.price !== null && (
            <div className="program__price">
              <span>Стоимость обучения</span>
              <b>{formatPrice(program.price)}</b>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Блок 1 ТЗ: три направления, внутри каждого — программы в раскрывающихся списках.
 * Квалификация, рабочая профессия, сроки после 9/11 класса, бюджет/платно и стоимость приходят из БД.
 */
export function ProgramsSection({ directions }: ProgramsSectionProps) {
  const [openPrograms, setOpenPrograms] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const initial: Record<string, boolean> = {};
    for (const direction of directions) {
      if (direction.programs[0]) initial[direction.programs[0].id] = true;
    }
    setOpenPrograms(initial);
  }, [directions]);

  const toggle = (programId: string) => {
    setOpenPrograms((current) => ({ ...current, [programId]: !current[programId] }));
  };

  const programCount = directions.reduce((sum, direction) => sum + direction.programs.length, 0);

  return (
    <section className="section programs-section" id="programs">
      <div className="container">
        <div className="section-head programs-section__head">
          <div className="section-head__main">
            <div className="section-kicker">
              <span className="section-kicker__num">01</span>
              <span>Образование</span>
            </div>
            <h2
              className="section-title"
              aria-label="Три направления – один подход: управление, ответственность, системное мышление"
            >
              Три направления <span className="text-crimson">–</span> один подход:
              <br />
              <span className="section-title__accent">
                управление, ответственность, системное мышление
              </span>
            </h2>
          </div>
          <div className="section-head__aside">
            <p>Выбери направление, которое откликается, и изучи программы.</p>
            <div className="programs-facts">
              <span>
                <GraduationCap size={16} /> {programCount}{' '}
                {pluralRu(programCount, 'программа', 'программы', 'программ')}
              </span>
              <span>
                <Landmark size={16} /> 3 направления
              </span>
              <span>
                <WalletCards size={16} /> Бюджет и платно
              </span>
            </div>
          </div>
        </div>

        <div className="directions">
          {directions.map((direction, index) => {
            const Icon = DIRECTION_ICONS[index % DIRECTION_ICONS.length];
            const number = DIRECTION_NUMBERS[index % DIRECTION_NUMBERS.length];
            const color = ['blue', 'crimson', 'gold'].includes(direction.color)
              ? direction.color
              : ['blue', 'crimson', 'gold'][index % 3];
            return (
              <article className={`direction-card direction-card--${color}`} key={direction.id}>
                <div className="direction-card__top">
                  <div className="direction-card__head">
                    <span className="direction-card__num">{number}</span>
                    <span className="direction-card__icon" aria-hidden="true">
                      <Icon size={25} strokeWidth={1.7} />
                    </span>
                  </div>
                  <h3 className="direction-card__title">{direction.title}</h3>
                  <p className="direction-card__desc">{direction.description}</p>
                  <div className="direction-card__meta">
                    <span>
                      {direction.programs.length}{' '}
                      {pluralRu(direction.programs.length, 'программа', 'программы', 'программ')}
                    </span>
                    <span className="direction-card__line" aria-hidden="true" />
                  </div>
                </div>

                <div className="program-list">
                  {direction.programs.length === 0 ? (
                    <p className="direction-card__empty">Программы этого направления скоро появятся.</p>
                  ) : (
                    direction.programs.map((program) => (
                      <DirectionProgramCard
                        key={program.id}
                        program={program}
                        open={Boolean(openPrograms[program.id])}
                        onToggle={() => toggle(program.id)}
                      />
                    ))
                  )}
                </div>
              </article>
            );
          })}
        </div>

      </div>
    </section>
  );
}
