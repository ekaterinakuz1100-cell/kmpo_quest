'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Save, TriangleAlert } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { api, getErrorMessage } from '@/lib/api';
import type { Program } from '@/lib/types';

export interface ProgramFormValues {
  directionId: string;
  code: string;
  title: string;
  qualification: string;
  extraQualification: string;
  duration9: string;
  budget9: string;
  paid9: string;
  duration11: string;
  budget11: string;
  paid11: string;
  price: string;
  sortOrder: string;
  isActive: boolean;
}

interface ProgramModalProps {
  open: boolean;
  program: Program | null;
  initialDirectionId: string;
  directions: { id: string; title: string }[];
  nextSortOrder?: number;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onToast: (kind: 'success' | 'error' | 'info', message: string) => void;
}

function numberToInput(value: number | null | undefined): string {
  return value === null || value === undefined ? '' : String(value);
}

function parseNullableNumber(value: string, label: string): number | null {
  const trimmed = value.trim().replace(',', '.');
  if (!trimmed) return null;
  const number = Number(trimmed);
  if (!Number.isFinite(number) || number < 0) throw new Error(`Поле «${label}» должно быть неотрицательным числом`);
  return Math.round(number);
}

/** Модальная форма добавления/редактирования программы направления (блок 1). */
export function ProgramModal({
  open,
  program,
  initialDirectionId,
  directions,
  nextSortOrder = 0,
  onClose,
  onSaved,
  onToast,
}: ProgramModalProps) {
  const [form, setForm] = useState<ProgramFormValues>({
    directionId: initialDirectionId,
    code: '',
    title: '',
    qualification: '',
    extraQualification: '',
    duration9: '',
    budget9: '',
    paid9: '',
    duration11: '',
    budget11: '',
    paid11: '',
    price: '',
    sortOrder: '0',
    isActive: true,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSaving(false);
    if (program) {
      setForm({
        directionId: program.directionId,
        code: program.code,
        title: program.title,
        qualification: program.qualification,
        extraQualification: program.extraQualification || '',
        duration9: program.duration9 || '',
        budget9: numberToInput(program.budget9),
        paid9: numberToInput(program.paid9),
        duration11: program.duration11 || '',
        budget11: numberToInput(program.budget11),
        paid11: numberToInput(program.paid11),
        price: numberToInput(program.price),
        sortOrder: String(program.sortOrder ?? 0),
        isActive: program.isActive,
      });
    } else {
      setForm({
        directionId: initialDirectionId || directions[0]?.id || '',
        code: '',
        title: '',
        qualification: '',
        extraQualification: '',
        duration9: '',
        budget9: '',
        paid9: '',
        duration11: '',
        budget11: '',
        paid11: '',
        price: '',
        sortOrder: String(nextSortOrder),
        isActive: true,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, program?.id, initialDirectionId]);

  const setField = <K extends keyof ProgramFormValues>(key: K, value: ProgramFormValues[K]) => {
    setForm((previous) => ({ ...previous, [key]: value }));
    if (error) setError(null);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    if (!form.directionId) {
      setError('Выберите направление');
      return;
    }
    if (!form.code.trim() || !form.title.trim() || !form.qualification.trim()) {
      setError('Заполните код, название программы и квалификацию');
      return;
    }
    try {
      const payload = {
        directionId: form.directionId,
        code: form.code.trim(),
        title: form.title.trim(),
        qualification: form.qualification.trim(),
        extraQualification: form.extraQualification.trim() || null,
        duration9: form.duration9.trim() || null,
        budget9: parseNullableNumber(form.budget9, 'Бюджет после 9 класса'),
        paid9: parseNullableNumber(form.paid9, 'Платные места после 9 класса'),
        duration11: form.duration11.trim() || null,
        budget11: parseNullableNumber(form.budget11, 'Бюджет после 11 класса'),
        paid11: parseNullableNumber(form.paid11, 'Платные места после 11 класса'),
        price: parseNullableNumber(form.price, 'Стоимость'),
        sortOrder: Number.parseInt(form.sortOrder || '0', 10) || 0,
        isActive: form.isActive,
      };
      setSaving(true);
      if (program) await api.adminUpdateProgram(program.id, payload);
      else await api.adminCreateProgram(payload);
      onToast('success', program ? 'Программа обновлена' : 'Программа добавлена');
      await onSaved();
      onClose();
    } catch (err) {
      setError(getErrorMessage(err, 'Не удалось сохранить программу'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      eyebrow="Направления и программы"
      title={program ? 'Редактировать программу' : 'Новая программа'}
      className="program-modal"
      closeOnBackdrop={!saving}
    >
      <form className="program-form" onSubmit={submit}>
        <div className="program-form__section">
          <div className="program-form__section-title">Основное</div>
          <div className="form-grid form-grid--two">
            <label className="field">
              <span className="field-label">Направление</span>
              <select
                className="input select"
                value={form.directionId}
                onChange={(event) => setField('directionId', event.target.value)}
                disabled={saving}
              >
                {directions.map((direction) => (
                  <option key={direction.id} value={direction.id}>
                    {direction.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Код специальности</span>
              <input
                className="input"
                value={form.code}
                onChange={(event) => setField('code', event.target.value)}
                placeholder="38.02.01"
                maxLength={32}
                disabled={saving}
                required
              />
            </label>
            <label className="field field--full">
              <span className="field-label">Название программы</span>
              <input
                className="input"
                value={form.title}
                onChange={(event) => setField('title', event.target.value)}
                placeholder="Например, Экономика и бух.учет (по отраслям)"
                maxLength={400}
                disabled={saving}
                required
              />
            </label>
            <label className="field field--full">
              <span className="field-label">Квалификация</span>
              <input
                className="input"
                value={form.qualification}
                onChange={(event) => setField('qualification', event.target.value)}
                placeholder="Кем выпускник становится после обучения"
                maxLength={400}
                disabled={saving}
                required
              />
            </label>
            <label className="field field--full">
              <span className="field-label">Дополнительная рабочая профессия</span>
              <textarea
                className="input textarea"
                value={form.extraQualification}
                onChange={(event) => setField('extraQualification', event.target.value)}
                placeholder="Несколько профессий разделяйте символом |"
                rows={2}
                maxLength={1000}
                disabled={saving}
              />
              <span className="field-hint">Необязательно. Несколько профессий разделяйте знаком «|».</span>
            </label>
          </div>
        </div>

        <div className="program-form__section">
          <div className="program-form__section-title">После 9 класса</div>
          <div className="form-grid form-grid--three">
            <label className="field">
              <span className="field-label">Срок обучения</span>
              <input
                className="input"
                value={form.duration9}
                onChange={(event) => setField('duration9', event.target.value)}
                placeholder="2 года 10 месяцев"
                disabled={saving}
              />
            </label>
            <label className="field">
              <span className="field-label">Бюджетных мест</span>
              <input
                className="input"
                type="number"
                min={0}
                step={1}
                value={form.budget9}
                onChange={(event) => setField('budget9', event.target.value)}
                placeholder="—"
                disabled={saving}
              />
            </label>
            <label className="field">
              <span className="field-label">Платных мест</span>
              <input
                className="input"
                type="number"
                min={0}
                step={1}
                value={form.paid9}
                onChange={(event) => setField('paid9', event.target.value)}
                placeholder="—"
                disabled={saving}
              />
            </label>
          </div>
        </div>

        <div className="program-form__section">
          <div className="program-form__section-title">После 11 класса</div>
          <div className="form-grid form-grid--three">
            <label className="field">
              <span className="field-label">Срок обучения</span>
              <input
                className="input"
                value={form.duration11}
                onChange={(event) => setField('duration11', event.target.value)}
                placeholder="1 год 10 месяцев"
                disabled={saving}
              />
            </label>
            <label className="field">
              <span className="field-label">Бюджетных мест</span>
              <input
                className="input"
                type="number"
                min={0}
                step={1}
                value={form.budget11}
                onChange={(event) => setField('budget11', event.target.value)}
                placeholder="Не указано"
                disabled={saving}
              />
            </label>
            <label className="field">
              <span className="field-label">Платных мест</span>
              <input
                className="input"
                type="number"
                min={0}
                step={1}
                value={form.paid11}
                onChange={(event) => setField('paid11', event.target.value)}
                placeholder="Не указано"
                disabled={saving}
              />
            </label>
          </div>
        </div>

        <div className="program-form__section">
          <div className="program-form__section-title">Стоимость и показ участникам</div>
          <div className="form-grid form-grid--three">
            <label className="field">
              <span className="field-label">Стоимость обучения, ₽</span>
              <input
                className="input"
                type="number"
                min={0}
                step={1}
                value={form.price}
                onChange={(event) => setField('price', event.target.value)}
                placeholder="260000"
                disabled={saving}
              />
            </label>
            <label className="field">
              <span className="field-label">Порядок вывода</span>
              <input
                className="input"
                type="number"
                step={1}
                value={form.sortOrder}
                onChange={(event) => setField('sortOrder', event.target.value)}
                disabled={saving}
              />
              <span className="field-hint">Меньшее число — выше в списке.</span>
            </label>
            <label className="checkbox-field program-form__active">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(event) => setField('isActive', event.target.checked)}
                disabled={saving}
              />
              <span>
                <b>Показывать участникам</b>
                <small>Снимите флажок, чтобы скрыть программу без удаления.</small>
              </span>
            </label>
          </div>
        </div>

        {error && (
          <div className="alert alert--error" role="alert">
            <TriangleAlert size={18} /> <span>{error}</span>
          </div>
        )}

        <div className="program-form__actions">
          <button type="button" className="btn btn-outline" onClick={onClose} disabled={saving}>
            Отмена
          </button>
          <button type="submit" className="btn btn-primary btn-lg" disabled={saving}>
            <Save size={18} /> {saving ? 'Сохраняем…' : program ? 'Сохранить изменения' : 'Добавить программу'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
