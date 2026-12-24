'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  BookOpenText,
  CalendarDays,
  Check,
  Gift,
  Image as ImageIcon,
  MessageSquareHeart,
  Pencil,
  Plus,
  Save,
  Trash2,
  TriangleAlert,
  Upload,
} from 'lucide-react';
import { api, getErrorMessage } from '@/lib/api';
import { formatNumber, formatPrice } from '@/lib/format';
import type { Content, Direction, FeedbackBlock, MerchBlock, Program, ScheduleContent } from '@/lib/types';
import { ProgramModal } from './ProgramModal';
import type { AdminToast } from './AdminApp';

interface ContentTabProps {
  content: Content;
  onChanged: () => Promise<void>;
  onToast: (kind: AdminToast['kind'], message: string) => void;
}

type ContentSection = 'programs' | 'schedule' | 'merch' | 'feedback';

export function ContentTab({ content, onChanged, onToast }: ContentTabProps) {
  const [section, setSection] = useState<ContentSection>('programs');

  const tabs: { id: ContentSection; label: string; icon: typeof BookOpenText }[] = [
    { id: 'programs', label: 'Направления и программы', icon: BookOpenText },
    { id: 'schedule', label: 'Расписание', icon: CalendarDays },
    { id: 'merch', label: 'Мерч', icon: Gift },
    { id: 'feedback', label: 'Отзыв', icon: MessageSquareHeart },
  ];

  return (
    <div className="content-tab">
      <div className="content-subnav" role="tablist" aria-label="Разделы контента">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={section === tab.id}
              className={`content-subnav__btn ${section === tab.id ? 'is-active' : ''}`}
              onClick={() => setSection(tab.id)}
            >
              <Icon size={18} /> {tab.label}
            </button>
          );
        })}
      </div>

      {section === 'programs' && <ProgramsEditor directions={content.directions} onChanged={onChanged} onToast={onToast} />}
      {section === 'schedule' && <ScheduleEditor schedule={content.schedule} onChanged={onChanged} onToast={onToast} />}
      {section === 'merch' && <MerchEditor merch={content.merch} onChanged={onChanged} onToast={onToast} />}
      {section === 'feedback' && <FeedbackEditor feedback={content.feedback} onChanged={onChanged} onToast={onToast} />}
    </div>
  );
}

// ── Блок 1: направления и программы ───────────────────────────────────────────

function ProgramsEditor({
  directions,
  onChanged,
  onToast,
}: {
  directions: Direction[];
  onChanged: () => Promise<void>;
  onToast: (kind: 'success' | 'error' | 'info', message: string) => void;
}) {
  return (
    <div className="programs-editor">
      <div className="content-intro">
        <div>
          <div className="eyebrow">Страница участника</div>
          <h2>Направления и программы</h2>
          <p>
            Меняйте названия и описания направлений, добавляйте и редактируйте программы. Участники увидят изменения сразу
            после сохранения. Порядок вывода регулируется полем «Порядок».
          </p>
        </div>
        <div className="content-intro__stat">
          <b>{directions.reduce((sum, direction) => sum + direction.programs.length, 0)}</b>
          <span>программ в справочнике</span>
        </div>
      </div>

      <div className="programs-editor__list">
        {directions.map((direction, index) => (
          <DirectionEditorCard
            key={direction.id}
            direction={direction}
            index={index}
            allDirections={directions}
            onChanged={onChanged}
            onToast={onToast}
          />
        ))}
      </div>
    </div>
  );
}

function DirectionEditorCard({
  direction,
  index,
  allDirections,
  onChanged,
  onToast,
}: {
  direction: Direction;
  index: number;
  allDirections: Direction[];
  onChanged: () => Promise<void>;
  onToast: (kind: 'success' | 'error' | 'info', message: string) => void;
}) {
  const [title, setTitle] = useState(direction.title);
  const [description, setDescription] = useState(direction.description);
  const [savingDir, setSavingDir] = useState(false);
  const [dirError, setDirError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [programModalOpen, setProgramModalOpen] = useState(false);
  const [editingProgram, setEditingProgram] = useState<Program | null>(null);

  useEffect(() => {
    setTitle(direction.title);
    setDescription(direction.description);
  }, [direction.id, direction.title, direction.description]);

  const saveDirection = async () => {
    if (!title.trim() || !description.trim()) {
      setDirError('Заполните название и описание направления');
      return;
    }
    setSavingDir(true);
    setDirError(null);
    try {
      await api.adminUpdateDirection(direction.id, { title: title.trim(), description: description.trim() });
      onToast('success', 'Направление сохранено');
      await onChanged();
    } catch (error) {
      const message = getErrorMessage(error, 'Не удалось сохранить направление');
      setDirError(message);
      onToast('error', message);
    } finally {
      setSavingDir(false);
    }
  };

  const openCreate = () => {
    setEditingProgram(null);
    setProgramModalOpen(true);
  };

  const openEdit = (program: Program) => {
    setEditingProgram(program);
    setProgramModalOpen(true);
  };

  const removeProgram = async (program: Program) => {
    if (
      !window.confirm(
        `Удалить программу «${program.code} ${program.title}»?\n\nОна исчезнет со страницы участников. Уже собранные коды и прогресс участников не пострадают.`,
      )
    ) {
      return;
    }
    setDeletingId(program.id);
    try {
      await api.adminDeleteProgram(program.id);
      onToast('success', 'Программа удалена');
      await onChanged();
    } catch (error) {
      onToast('error', getErrorMessage(error, 'Не удалось удалить программу'));
    } finally {
      setDeletingId(null);
    }
  };

  const nextSortOrder =
    direction.programs.reduce((max, program) => Math.max(max, program.sortOrder || 0), 0) + 1;
  const color = ['blue', 'crimson', 'gold'].includes(direction.color) ? direction.color : 'blue';

  return (
    <section className={`admin-card direction-editor direction-editor--${color}`}>
      <div className="direction-editor__head">
        <div className="direction-editor__num">{String(index + 1).padStart(2, '0')}</div>
        <div className="direction-editor__title">
          <div className="eyebrow">Направление {index + 1}</div>
          <h3>{title || 'Без названия'}</h3>
        </div>
        <span className="count-pill">{direction.programs.length} программ</span>
      </div>

      <div className="direction-editor__fields">
        <label className="field">
          <span className="field-label">Название направления</span>
          <input
            className="input"
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              if (dirError) setDirError(null);
            }}
            maxLength={200}
            disabled={savingDir}
          />
        </label>
        <label className="field">
          <span className="field-label">Описание направления</span>
          <textarea
            className="input textarea"
            value={description}
            onChange={(event) => {
              setDescription(event.target.value);
              if (dirError) setDirError(null);
            }}
            rows={3}
            maxLength={2500}
            disabled={savingDir}
          />
        </label>
        <div className="direction-editor__save-row">
          {dirError && (
            <span className="inline-error">
              <TriangleAlert size={15} /> {dirError}
            </span>
          )}
          <button type="button" className="btn btn-outline btn-sm" onClick={() => void saveDirection()} disabled={savingDir}>
            <Save size={16} /> {savingDir ? 'Сохраняем…' : 'Сохранить направление'}
          </button>
        </div>
      </div>

      <div className="direction-editor__programs">
        <div className="direction-editor__programs-head">
          <h4>Программы направления</h4>
          <button type="button" className="btn btn-primary btn-sm" onClick={openCreate}>
            <Plus size={16} /> Добавить программу
          </button>
        </div>

        {direction.programs.length === 0 ? (
          <div className="admin-empty admin-empty--small">
            <BookOpenText size={26} />
            <p>В этом направлении пока нет программ. Добавьте первую.</p>
          </div>
        ) : (
          <div className="admin-program-list">
            {direction.programs.map((program) => (
              <div className={`admin-program-row ${program.isActive === false ? 'is-inactive' : ''}`} key={program.id}>
                <div className="admin-program-row__code">{program.code}</div>
                <div className="admin-program-row__main">
                  <b>{program.title}</b>
                  <small>
                    {program.qualification}
                    {program.price !== null ? ` · ${formatPrice(program.price)}` : ''}
                  </small>
                  <div className="admin-program-row__facts">
                    {program.duration9 && <span>9 кл. · {program.duration9}</span>}
                    {program.budget9 !== null && <span>бюджет {formatNumber(program.budget9)}</span>}
                    {program.paid9 !== null && <span>платно {formatNumber(program.paid9)}</span>}
                    {program.duration11 && <span>11 кл. · {program.duration11}</span>}
                    {!program.isActive && <span className="status-chip status-chip--off">Скрыта</span>}
                  </div>
                </div>
                <div className="admin-program-row__actions">
                  <button type="button" className="icon-btn" onClick={() => openEdit(program)} aria-label={`Редактировать программу ${program.code}`} title="Редактировать">
                    <Pencil size={17} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn icon-btn--danger"
                    onClick={() => void removeProgram(program)}
                    disabled={deletingId === program.id}
                    aria-label={`Удалить программу ${program.code}`}
                    title="Удалить"
                  >
                    <Trash2 size={17} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <ProgramModal
        open={programModalOpen}
        program={editingProgram}
        initialDirectionId={direction.id}
        directions={allDirections.map((item) => ({ id: item.id, title: item.title }))}
        nextSortOrder={nextSortOrder}
        onClose={() => setProgramModalOpen(false)}
        onSaved={onChanged}
        onToast={onToast}
      />
    </section>
  );
}

// ── Блок 2: расписание ────────────────────────────────────────────────────────

function ScheduleEditor({
  schedule,
  onChanged,
  onToast,
}: {
  schedule: ScheduleContent;
  onChanged: () => Promise<void>;
  onToast: (kind: 'success' | 'error' | 'info', message: string) => void;
}) {
  const [title, setTitle] = useState(schedule.title);
  const [caption, setCaption] = useState(schedule.caption || '');
  const [text, setText] = useState(schedule.text || '');
  const [imageUrl, setImageUrl] = useState(schedule.imageUrl);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setTitle(schedule.title);
    setCaption(schedule.caption || '');
    setText(schedule.text || '');
    setImageUrl(schedule.imageUrl);
  }, [schedule.title, schedule.caption, schedule.text, schedule.imageUrl]);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Поддерживаются только PNG, JPEG и WebP');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setError('Файл больше 8 МБ — уменьшите изображение и попробуйте снова');
      return;
    }
    setUploading(true);
    try {
      const response = await api.adminUploadSchedule(file);
      setImageUrl(response.url);
      onToast('success', 'Изображение загружено. Нажмите «Сохранить расписание», чтобы опубликовать его.');
    } catch (err) {
      const message = getErrorMessage(err, 'Не удалось загрузить изображение');
      setError(message);
      onToast('error', message);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || uploading) return;
    if (!title.trim()) {
      setError('Укажите заголовок расписания');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api.adminUpdateSchedule({ title: title.trim(), caption: caption.trim(), text: text.trim(), imageUrl });
      onToast('success', 'Расписание обновлено — участники уже видят новую версию');
      await onChanged();
    } catch (err) {
      const message = getErrorMessage(err, 'Не удалось сохранить расписание');
      setError(message);
      onToast('error', message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="schedule-editor" onSubmit={save}>
      <div className="content-intro">
        <div>
          <div className="eyebrow">Страница участника</div>
          <h2>Расписание мероприятия</h2>
          <p>
            Замените картинку расписания и при необходимости измените заголовок, подпись или текст. Новая версия появится на
            странице участника сразу после сохранения.
          </p>
        </div>
      </div>

      <div className="schedule-editor__grid">
        <section className="admin-card schedule-editor__preview-card">
          <div className="admin-card__head">
            <div>
              <div className="eyebrow">Предпросмотр</div>
              <h3>Текущее изображение</h3>
            </div>
            <ImageIcon size={21} />
          </div>
          <div className="schedule-editor__preview">
            {imageUrl ? <img src={imageUrl} alt="Предпросмотр расписания" /> : <div className="admin-empty">Изображение не выбрано</div>}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="visually-hidden"
            onChange={(event) => void upload(event.target.files?.[0])}
            aria-label="Файл нового расписания"
          />
          <button
            type="button"
            className="btn btn-outline btn-block"
            onClick={() => fileRef.current?.click()}
            disabled={uploading || saving}
          >
            <Upload size={17} /> {uploading ? 'Загружаем изображение…' : 'Заменить картинку расписания'}
          </button>
          <p className="field-hint schedule-editor__upload-hint">PNG, JPEG или WebP, до 8 МБ. Файл загружается на сервер колледжа.</p>
        </section>

        <section className="admin-card schedule-editor__form-card">
          <div className="admin-card__head">
            <div>
              <div className="eyebrow">Текст на странице</div>
              <h3>Заголовок и описание</h3>
            </div>
            <Pencil size={20} />
          </div>
          <label className="field">
            <span className="field-label">Заголовок блока</span>
            <input className="input" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} disabled={saving} />
          </label>
          <label className="field">
            <span className="field-label">Подпись под заголовком</span>
            <input
              className="input"
              value={caption}
              onChange={(event) => setCaption(event.target.value)}
              maxLength={300}
              placeholder="Например, День открытых дверей"
              disabled={saving}
            />
          </label>
          <label className="field">
            <span className="field-label">Текст рядом с расписанием (необязательно)</span>
            <textarea
              className="input textarea"
              value={text}
              onChange={(event) => setText(event.target.value)}
              rows={7}
              maxLength={4000}
              placeholder="Добавьте пояснение или изменения в программе дня. Каждая новая строка станет отдельным абзацем."
              disabled={saving}
            />
            <span className="field-hint">Если оставить поле пустым, на странице останется только изображение и подпись.</span>
          </label>
          {error && (
            <div className="alert alert--error" role="alert">
              <TriangleAlert size={18} /> <span>{error}</span>
            </div>
          )}
          <div className="schedule-editor__actions">
            <button type="submit" className="btn btn-primary btn-lg" disabled={saving || uploading}>
              <Save size={18} /> {saving ? 'Сохраняем…' : 'Сохранить расписание'}
            </button>
          </div>
        </section>
      </div>
    </form>
  );
}

// ── Блок 3: мерч ──────────────────────────────────────────────────────────────

function MerchEditor({
  merch,
  onChanged,
  onToast,
}: {
  merch: MerchBlock;
  onChanged: () => Promise<void>;
  onToast: (kind: 'success' | 'error' | 'info', message: string) => void;
}) {
  const [form, setForm] = useState<MerchBlock>({
    eyebrow: merch.eyebrow || '',
    title: merch.title || '',
    subtitle: merch.subtitle || '',
    rules: [...(merch.rules || [])],
    prizeNote: merch.prizeNote || '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setForm({
      eyebrow: merch.eyebrow || '',
      title: merch.title || '',
      subtitle: merch.subtitle || '',
      rules: [...(merch.rules || [])],
      prizeNote: merch.prizeNote || '',
    });
  }, [merch]);

  const updateRule = (index: number, value: string) => {
    setForm((previous) => ({ ...previous, rules: previous.rules.map((rule, i) => (i === index ? value : rule)) }));
    if (error) setError(null);
  };

  const addRule = () => {
    setForm((previous) => (previous.rules.length >= 6 ? previous : { ...previous, rules: [...previous.rules, ''] }));
  };

  const removeRule = (index: number) => {
    setForm((previous) => ({ ...previous, rules: previous.rules.filter((_, i) => i !== index) }));
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!form.title.trim()) {
      setError('Укажите заголовок блока мерча');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api.adminUpdateBlock('merch', { ...form, rules: form.rules.map((rule) => rule.trim()).filter(Boolean) });
      onToast('success', 'Мерч обновлён');
      await onChanged();
    } catch (err) {
      const message = getErrorMessage(err, 'Не удалось сохранить блок мерча');
      setError(message);
      onToast('error', message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="block-editor" onSubmit={save}>
      <div className="content-intro">
        <div>
          <div className="eyebrow">Страница участника</div>
          <h2>Мерч и бонусная программа</h2>
          <p>
            Заголовок, подзаголовок, правила и подсказка, где получить подарок. Список пяти этапов и ссылки ВКонтакте/MAX
            остаются неизменными.
          </p>
        </div>
        <div className="content-intro__stat content-intro__stat--icon"><Gift size={28} /></div>
      </div>

      <section className="admin-card block-editor__card">
        <div className="form-grid form-grid--two">
          <label className="field">
            <span className="field-label">Надзаголовок</span>
            <input
              className="input"
              value={form.eyebrow}
              onChange={(event) => setForm({ ...form, eyebrow: event.target.value })}
              maxLength={120}
              placeholder="Бонусная программа"
              disabled={saving}
            />
          </label>
          <label className="field">
            <span className="field-label">Заголовок блока</span>
            <input
              className="input"
              value={form.title}
              onChange={(event) => {
                setForm({ ...form, title: event.target.value });
                if (error) setError(null);
              }}
              maxLength={250}
              placeholder="Собирай коды и выигрывай мерч!"
              disabled={saving}
              required
            />
          </label>
          <label className="field field--full">
            <span className="field-label">Подзаголовок</span>
            <input
              className="input"
              value={form.subtitle}
              onChange={(event) => setForm({ ...form, subtitle: event.target.value })}
              maxLength={300}
              placeholder="Чем больше кодов — тем круче подарок!"
              disabled={saving}
            />
          </label>
        </div>

        <div className="block-editor__rules-head">
          <div>
            <span className="field-label">Правила и подсказки</span>
            <span className="field-hint">Показываются в карточке прогресса. Максимум 6 строк.</span>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={addRule} disabled={saving || form.rules.length >= 6}>
            <Plus size={16} /> Добавить строку
          </button>
        </div>
        <div className="rule-editor-list">
          {form.rules.map((rule, index) => (
            <div className="rule-editor" key={index}>
              <span className="rule-editor__num">{index + 1}</span>
              <input
                className="input"
                value={rule}
                onChange={(event) => updateRule(index, event.target.value)}
                maxLength={400}
                placeholder="Текст правила или подсказки"
                disabled={saving}
              />
              <button
                type="button"
                className="icon-btn icon-btn--danger"
                onClick={() => removeRule(index)}
                aria-label={`Удалить строку ${index + 1}`}
                disabled={saving}
              >
                <Trash2 size={17} />
              </button>
            </div>
          ))}
          {form.rules.length === 0 && <p className="admin-empty admin-empty--small">Правил пока нет — добавьте первую строку.</p>}
        </div>

        <label className="field">
          <span className="field-label">Где получить подарок</span>
          <input
            className="input"
            value={form.prizeNote}
            onChange={(event) => setForm({ ...form, prizeNote: event.target.value })}
            maxLength={500}
            placeholder="За подарками приходи на информационную стойку в холле."
            disabled={saving}
          />
        </label>

        {error && (
          <div className="alert alert--error" role="alert">
            <TriangleAlert size={18} /> <span>{error}</span>
          </div>
        )}
        <div className="block-editor__actions">
          <button type="submit" className="btn btn-primary btn-lg" disabled={saving}>
            <Save size={18} /> {saving ? 'Сохраняем…' : 'Сохранить мерч'}
          </button>
        </div>
      </section>
    </form>
  );
}

// ── Блок 4: отзыв ─────────────────────────────────────────────────────────────

function FeedbackEditor({
  feedback,
  onChanged,
  onToast,
}: {
  feedback: FeedbackBlock;
  onChanged: () => Promise<void>;
  onToast: (kind: 'success' | 'error' | 'info', message: string) => void;
}) {
  const [form, setForm] = useState<FeedbackBlock>({
    eyebrow: feedback.eyebrow || '',
    title: feedback.title || '',
    text: feedback.text || '',
    buttonLabel: feedback.buttonLabel || '',
    link: feedback.link || '',
    note: feedback.note || '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setForm({
      eyebrow: feedback.eyebrow || '',
      title: feedback.title || '',
      text: feedback.text || '',
      buttonLabel: feedback.buttonLabel || '',
      link: feedback.link || '',
      note: feedback.note || '',
    });
  }, [feedback]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!form.title.trim() || !form.buttonLabel.trim()) {
      setError('Заполните заголовок и текст кнопки');
      return;
    }
    if (!/^https?:\/\//i.test(form.link.trim())) {
      setError('Ссылка должна начинаться с http:// или https://');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api.adminUpdateBlock('feedback', {
        ...form,
        title: form.title.trim(),
        buttonLabel: form.buttonLabel.trim(),
        link: form.link.trim(),
      });
      onToast('success', 'Отзыв обновлён');
      await onChanged();
    } catch (err) {
      const message = getErrorMessage(err, 'Не удалось сохранить блок отзыва');
      setError(message);
      onToast('error', message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="block-editor" onSubmit={save}>
      <div className="content-intro">
        <div>
          <div className="eyebrow">Страница участника</div>
          <h2>Отзыв о мероприятии</h2>
          <p>
            Текст призыва, подпись кнопки и ссылка на Яндекс Карты. Ссылка открывается в новой вкладке; никакие счётчики и
            UTM-метки не добавляются.
          </p>
        </div>
        <div className="content-intro__stat content-intro__stat--icon"><MessageSquareHeart size={28} /></div>
      </div>

      <section className="admin-card block-editor__card">
        <div className="form-grid form-grid--two">
          <label className="field">
            <span className="field-label">Надзаголовок</span>
            <input
              className="input"
              value={form.eyebrow}
              onChange={(event) => setForm({ ...form, eyebrow: event.target.value })}
              maxLength={120}
              placeholder="Обратная связь"
              disabled={saving}
            />
          </label>
          <label className="field">
            <span className="field-label">Заголовок блока</span>
            <input
              className="input"
              value={form.title}
              onChange={(event) => {
                setForm({ ...form, title: event.target.value });
                if (error) setError(null);
              }}
              maxLength={250}
              placeholder="Оставь отзыв о мероприятии!"
              disabled={saving}
              required
            />
          </label>
          <label className="field field--full">
            <span className="field-label">Текст призыва</span>
            <textarea
              className="input textarea"
              value={form.text}
              onChange={(event) => setForm({ ...form, text: event.target.value })}
              rows={4}
              maxLength={2000}
              placeholder="Нам будет приятно узнать, что тебе понравилось…"
              disabled={saving}
            />
          </label>
          <label className="field">
            <span className="field-label">Текст кнопки</span>
            <input
              className="input"
              value={form.buttonLabel}
              onChange={(event) => {
                setForm({ ...form, buttonLabel: event.target.value });
                if (error) setError(null);
              }}
              maxLength={200}
              placeholder="Оставить отзыв на Яндекс Картах"
              disabled={saving}
              required
            />
          </label>
          <label className="field">
            <span className="field-label">Ссылка на отзыв</span>
            <input
              className="input"
              type="url"
              value={form.link}
              onChange={(event) => {
                setForm({ ...form, link: event.target.value });
                if (error) setError(null);
              }}
              maxLength={1000}
              placeholder="https://yandex.ru/maps/..."
              disabled={saving}
              required
            />
          </label>
          <label className="field field--full">
            <span className="field-label">Примечание под кнопкой</span>
            <input
              className="input"
              value={form.note}
              onChange={(event) => setForm({ ...form, note: event.target.value })}
              maxLength={300}
              placeholder="Откроется в новой вкладке"
              disabled={saving}
            />
          </label>
        </div>

        {error && (
          <div className="alert alert--error" role="alert">
            <TriangleAlert size={18} /> <span>{error}</span>
          </div>
        )}
        <div className="block-editor__actions">
          <button type="submit" className="btn btn-primary btn-lg" disabled={saving}>
            <Save size={18} /> {saving ? 'Сохраняем…' : 'Сохранить отзыв'}
          </button>
        </div>
      </section>
    </form>
  );
}
