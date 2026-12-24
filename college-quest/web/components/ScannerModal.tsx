'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Camera,
  CheckCircle2,
  Gift,
  Keyboard,
  ScanLine,
  Sparkles,
  TriangleAlert,
} from 'lucide-react';
import { Modal } from './ui/Modal';
import { QrCamera } from './QrCamera';
import { getErrorMessage } from '@/lib/api';
import {
  extractStationCodeFromQr,
  normalizeDigits,
  pluralRu,
} from '@/lib/format';
import type { CompleteResponse } from '@/lib/types';

interface ScannerModalProps {
  open: boolean;
  onClose: () => void;
  initialTab?: 'camera' | 'manual';
  onComplete: (code: string, method: 'qr' | 'manual') => Promise<CompleteResponse>;
}

/**
 * Сканер кодов станций: встроенная камера (html5-qrcode) или ручной ввод шестизначного кода.
 * После успеха показывает результат и обновлённый прогресс; повторное сканирование идемпотентно.
 */
export function ScannerModal({ open, onClose, initialTab = 'camera', onComplete }: ScannerModalProps) {
  const [tab, setTab] = useState<'camera' | 'manual'>(initialTab);
  const [codeInput, setCodeInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [result, setResult] = useState<CompleteResponse | null>(null);
  const manualInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setCodeInput('');
    setBusy(false);
    setError(null);
    setCameraError(null);
    setResult(null);
  }, [open, initialTab]);

  useEffect(() => {
    if (!open || tab !== 'manual' || result) return;
    const timer = window.setTimeout(() => manualInputRef.current?.focus(), 80);
    return () => window.clearTimeout(timer);
  }, [open, tab, result]);

  const submitCode = async (rawCode: string, method: 'qr' | 'manual') => {
    if (busy) return;
    const digits = normalizeDigits(rawCode);
    if (digits.length !== 6) {
      setError('Код станции состоит из шести цифр. Проверьте код и попробуйте ещё раз.');
      return;
    }
    setBusy(true);
    setError(null);
    setCameraError(null);
    try {
      const response = await onComplete(digits, method);
      setResult(response);
      setCodeInput('');
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDecoded = (text: string) => {
    const parsed = extractStationCodeFromQr(text);
    if (!parsed) {
      setError('На QR-коде нет шестизначного кода станции. Попробуйте другой QR или введите цифровой код вручную.');
      return;
    }
    setCodeInput(parsed);
    void submitCode(parsed, 'qr');
  };

  const submitManual = (event: FormEvent) => {
    event.preventDefault();
    void submitCode(codeInput, 'manual');
  };

  const switchTab = (next: 'camera' | 'manual') => {
    setTab(next);
    setError(null);
    setCameraError(null);
  };

  const resetForNext = () => {
    setResult(null);
    setError(null);
    setCameraError(null);
    setCodeInput('');
    setTab('camera');
  };

  const cameraActive = open && tab === 'camera' && !busy && !result;

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      eyebrow={result ? 'Этап маршрута' : 'Сканер кодов'}
      title={result ? 'Отличная работа!' : 'Сканировать код станции'}
      className="scanner-modal"
    >
      {result ? (
        <div className="scan-success">
          <div className={`scan-success__badge ${result.alreadyCompleted ? 'scan-success__badge--repeat' : ''}`}>
            {result.alreadyCompleted ? <Sparkles size={40} /> : <CheckCircle2 size={44} />}
            <span className="scan-success__confetti" aria-hidden="true">
              <i /> <i /> <i /> <i /> <i /> <i />
            </span>
          </div>
          <div className="eyebrow">{result.alreadyCompleted ? 'Уже было засчитано' : 'Код принят'}</div>
          <h3>{result.stationName}</h3>
          <p className="scan-success__text">
            {result.alreadyCompleted
              ? 'Этот этап уже засчитан.'
              : 'Этап засчитан. Отлично!'}
          </p>
          <div className="scan-success__progress">
            <div className="scan-success__count">
              <b>{result.state.completedCount}</b>
              <span>из {result.state.totalStations} кодов собрано</span>
            </div>
            <div className="progress-bar" aria-hidden="true">
              <span
                style={{
                  width: `${result.state.totalStations ? Math.min(100, (result.state.completedCount / result.state.totalStations) * 100) : 0}%`,
                }}
              />
            </div>
            {result.state.completedAll ? (
              <div className="scan-success__prize">
                <Gift size={19} />
                <span>Маршрут пройден! Покажи этот экран на информационной стойке в холле и забери мерч.</span>
              </div>
            ) : (
              <div className="scan-success__next">
                Осталось собрать {result.state.totalStations - result.state.completedCount}{' '}
                {pluralRu(result.state.totalStations - result.state.completedCount, 'код', 'кода', 'кодов')}.
              </div>
            )}
          </div>
          <div className="scan-success__actions">
            {!result.state.completedAll && (
              <button type="button" className="btn btn-primary" onClick={resetForNext}>
                <ScanLine size={18} /> Сканировать ещё
              </button>
            )}
            <button type="button" className={`btn ${result.state.completedAll ? 'btn-primary' : 'btn-outline'}`} onClick={onClose}>
              {result.state.completedAll ? 'К моему маршруту' : 'Продолжить маршрут'}
            </button>
          </div>
        </div>
      ) : (
        <div className="scanner">
          <div className="scanner__tabs" role="tablist" aria-label="Способ ввода кода">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'camera'}
              className={`scanner__tab ${tab === 'camera' ? 'is-active' : ''}`}
              onClick={() => switchTab('camera')}
            >
              <Camera size={18} /> Сканировать QR
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'manual'}
              className={`scanner__tab ${tab === 'manual' ? 'is-active' : ''}`}
              onClick={() => switchTab('manual')}
            >
              <Keyboard size={18} /> Ввести цифровой код
            </button>
          </div>

          {tab === 'camera' ? (
            <div className="scanner__camera-wrap">
              <QrCamera active={cameraActive} onDecoded={handleDecoded} onError={(message) => setCameraError(message)} />
              {cameraError && (
                <div className="alert alert--error" role="alert">
                  <TriangleAlert size={18} />
                  <div>
                    <span>{cameraError}</span>
                    <button type="button" className="alert__link" onClick={() => switchTab('manual')}>
                      Ввести код вручную
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <form className="scanner__manual" onSubmit={submitManual}>
              <div className="scanner__manual-head">
                <div className="scanner__manual-icon">
                  <Keyboard size={24} />
                </div>
                <div>
                  <h3>Цифровой код со станции</h3>
                  <p>Введите шестизначный код, указанный на станции.</p>
                </div>
              </div>
              <label className="field">
                <span className="field-label">Код станции</span>
                <input
                  ref={manualInputRef}
                  className="input input--station-code"
                  value={codeInput}
                  onChange={(event) => {
                    setCodeInput(normalizeDigits(event.target.value));
                    if (error) setError(null);
                  }}
                  placeholder="000000"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]*"
                  maxLength={6}
                  spellCheck={false}
                  aria-invalid={Boolean(error)}
                  disabled={busy}
                />
              </label>
              <button type="submit" className="btn btn-primary btn-block btn-lg" disabled={busy || codeInput.length !== 6}>
                {busy ? 'Проверяем код…' : 'Засчитать этап'}
              </button>
            </form>
          )}

          {error && tab === 'camera' && (
            <div className="alert alert--error" role="alert">
              <TriangleAlert size={18} /> <span>{error}</span>
            </div>
          )}
          {error && tab === 'manual' && (
            <div className="alert alert--error" role="alert">
              <TriangleAlert size={18} /> <span>{error}</span>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
