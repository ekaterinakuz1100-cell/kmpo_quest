'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock3,
  Copy,
  Download,
  Info,
  Printer,
  QrCode,
  RefreshCw,
  Sparkles,
  TriangleAlert,
} from 'lucide-react';
import { StationIcon } from '../StationIcon';
import { api, getErrorMessage } from '@/lib/api';
import { copyToClipboard } from '@/lib/clipboard';
import {
  formatCountdown,
  formatDateTimeFull,
  formatShortDate,
  groupStationCode,
  pluralRu,
} from '@/lib/format';
import type { StaffCode, Station } from '@/lib/types';
import type { AdminToast } from './AdminApp';

interface CodesTabProps {
  stations: Station[];
  onStatsRefresh: () => void;
  onToast: (kind: AdminToast['kind'], message: string) => void;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

/**
 * Генерация и просмотр собственных кодов станций. Код действует 30 минут;
 * QR кодирует только шестизначный цифровой код. Печать формирует автономное окно без внешних ресурсов.
 */
export function CodesTab({ stations, onStatsRefresh, onToast }: CodesTabProps) {
  const codeStations = useMemo(() => stations.filter((station) => station.type === 'CODE'), [stations]);
  const [stationId, setStationId] = useState('');
  const [codes, setCodes] = useState<StaffCode[]>([]);
  const [selected, setSelected] = useState<StaffCode | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!stationId && codeStations[0]) setStationId(codeStations[0].id);
  }, [codeStations, stationId]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const fetchCodes = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    setLoadError(null);
    try {
      const response = await api.staffCodes();
      setCodes(response.codes);
      setSelected((previous) => {
        if (!previous) return response.codes[0] ?? null;
        return response.codes.find((item) => item.id === previous.id) ?? response.codes[0] ?? null;
      });
    } catch (error) {
      setLoadError(getErrorMessage(error, 'Не удалось загрузить ваши коды'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchCodes(true);
  }, [fetchCodes]);

  const generate = async () => {
    if (!stationId || generating) return;
    setGenerating(true);
    try {
      const created = await api.staffCreateCode(stationId);
      setCodes((previous) => [created, ...previous.filter((item) => item.id !== created.id)]);
      setSelected(created);
      setNow(Date.now());
      setCopied(false);
      onStatsRefresh();
      onToast('success', `Код для станции «${created.station?.name || 'станция'}» готов. Он действует 30 минут.`);
    } catch (error) {
      onToast('error', getErrorMessage(error, 'Не удалось сгенерировать код'));
    } finally {
      setGenerating(false);
    }
  };

  const copyCode = async (code: string) => {
    const ok = await copyToClipboard(code);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1700);
      onToast('success', 'Цифровой код скопирован');
    } else {
      onToast('error', 'Не удалось скопировать код — выделите его вручную');
    }
  };

  const printCode = (item: StaffCode) => {
    if (!item.qrDataUrl) {
      onToast('error', 'QR-код ещё не готов, попробуйте открыть предпросмотр заново');
      return;
    }
    const popup = window.open('', '_blank', 'width=680,height=820');
    if (!popup) {
      onToast('error', 'Браузер заблокировал окно печати. Разрешите всплывающие окна для этого сайта.');
      return;
    }
    const stationName = escapeHtml(item.station?.name || 'Станция');
    const codeGrouped = escapeHtml(groupStationCode(item.code));
    const expires = escapeHtml(formatDateTimeFull(item.expiresAt));
    const qr = item.qrDataUrl;
    popup.document.open();
    popup.document.write(`<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><title>Код станции ${codeGrouped}</title>
<style>
@page{margin:12mm}
*{box-sizing:border-box}
body{margin:0;font-family:Arial,"Segoe UI",sans-serif;color:#202736;background:#fff}
.sheet{max-width:600px;margin:0 auto;text-align:center}
.brand{display:flex;align-items:center;justify-content:center;gap:12px;font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:#5A6075;margin-bottom:26px}
.brand img{height:46px;width:auto}
h1{font-size:30px;line-height:1.15;margin:0 0 8px;color:#2A344F}
.station{font-size:18px;font-weight:700;color:#A31D3E;margin:0 0 22px}
.qr{border:2px solid #2A344F;border-radius:24px;padding:18px;display:inline-block;background:#fff}
.qr img{display:block;width:330px;height:330px}
.code{font-family:Consolas,"Courier New",monospace;font-size:54px;font-weight:700;letter-spacing:6px;color:#2A344F;margin:20px 0 4px}
.caption{font-size:15px;color:#5A6075;margin:0}
.ttl{display:inline-block;margin-top:18px;padding:10px 18px;border-radius:999px;background:#F7F3EA;color:#8C774C;font-weight:700;font-size:14px}
.how{margin:22px auto 0;max-width:460px;font-size:14px;line-height:1.55;color:#4C5468}
.foot{margin-top:26px;padding-top:12px;border-top:1px solid #DAD6CC;font-size:11px;color:#7B8191;letter-spacing:.04em}
@media print{.ttl{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style></head><body><div class="sheet">
<div class="brand"><img src="${escapeHtml(window.location.origin)}/brand/logo-blue.webp" alt="">Колледж Президентской академии</div>
<h1>${stationName}</h1><p class="station">Сканируй QR или введи цифровой код в приложении</p>
<div class="qr"><img src="${qr}" alt="QR-код"></div>
<div class="code">${codeGrouped}</div>
<p class="caption">Цифровой код станции</p>
<div class="ttl">Действует 30 минут · до ${expires}</div>
<p class="how">Открой приложение «День открытых дверей», нажми «Сканировать QR» и наведи камеру на код выше — или введи шесть цифр вручную. Этап засчитается автоматически.</p>
<div class="foot">Колледж Президентской академии · День открытых дверей</div>
</div></body></html>`);
    popup.document.close();
    popup.focus();
    window.setTimeout(() => {
      try {
        popup.print();
      } catch {
        // Пользователь может распечатать вручную из открытого окна.
      }
    }, 600);
  };

  const selectedExpired = selected ? new Date(selected.expiresAt).getTime() <= now : false;
  const selectedStation = selected?.station || codeStations.find((station) => station.id === selected?.stationId) || null;
  const activeCodesCount = codes.filter((item) => new Date(item.expiresAt).getTime() > now).length;

  return (
    <div className="codes-tab">
      <section className="admin-card codes-generator">
        <div className="codes-generator__intro">
          <div className="eyebrow">Шаг 1 · выберите станцию</div>
          <h2>Новый код на 30 минут</h2>
          <p>Код можно показывать сразу нескольким участникам: каждый сможет засчитать этап, пока не истекло время действия.</p>
        </div>
        <div className="station-picker" role="group" aria-label="Станция для генерации кода">
          {codeStations.map((station) => (
            <button
              key={station.id}
              type="button"
              className={`station-option ${stationId === station.id ? 'is-selected' : ''}`}
              onClick={() => setStationId(station.id)}
              aria-pressed={stationId === station.id}
            >
              <span className="station-option__icon"><StationIcon icon={station.icon} size={22} /></span>
              <span className="station-option__text">
                <b>{station.name}</b>
                <small>{station.description}</small>
              </span>
              <span className="station-option__check" aria-hidden="true">
                {stationId === station.id && <Check size={16} />}
              </span>
            </button>
          ))}
        </div>
        <div className="codes-generator__action">
          <button type="button" className="btn btn-primary btn-lg" onClick={() => void generate()} disabled={!stationId || generating}>
            <Sparkles size={19} /> {generating ? 'Генерируем код…' : 'Сгенерировать код на 30 минут'}
          </button>
          <span className="codes-generator__note">
            <Info size={15} /> QR кодирует только шестизначный код — никаких ссылок и сторонних сервисов
          </span>
        </div>
      </section>

      <div className="codes-grid">
        <section className="admin-card code-preview" aria-live="polite">
          <div className="admin-card__head">
            <div>
              <div className="eyebrow">Шаг 2 · покажите участникам</div>
              <h3>{selected ? 'QR и цифровой код' : 'Здесь появится ваш код'}</h3>
            </div>
            {selected && (
              <span className={`code-timer ${selectedExpired ? 'is-expired' : ''}`}>
                <Clock3 size={15} /> {selectedExpired ? 'Срок истёк' : formatCountdown(selected.expiresAt, now)}
              </span>
            )}
          </div>

          {selected ? (
            <>
              <div className="code-preview__station">
                <span className="code-preview__station-icon">
                  <StationIcon icon={selectedStation?.icon || 'star'} size={20} />
                </span>
                <div>
                  <b>{selectedStation?.name || 'Станция'}</b>
                  <small>Код создан {formatShortDate(selected.createdAt, true)}</small>
                </div>
              </div>

              <div className={`code-preview__body ${selectedExpired ? 'is-expired' : ''}`}>
                <div className="code-preview__qr">
                  {selected.qrDataUrl ? (
                    <img src={selected.qrDataUrl} alt={`QR-код станции ${selectedStation?.name || ''}`} width={260} height={260} />
                  ) : (
                    <div className="qr-placeholder"><QrCode size={52} /></div>
                  )}
                  {selectedExpired && <span className="code-preview__expired-overlay">Срок действия истёк</span>}
                </div>
                <div className="code-preview__info">
                  <span className="field-label">Цифровой код для ручного ввода</span>
                  <div className="code-big" aria-label={`Цифровой код ${selected.code}`}>{groupStationCode(selected.code)}</div>
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => void copyCode(selected.code)} disabled={selectedExpired}>
                    {copied ? <Check size={16} /> : <Copy size={16} />} {copied ? 'Скопировано' : 'Скопировать код'}
                  </button>
                  <dl className="code-preview__meta">
                    <div>
                      <dt>Действует до</dt>
                      <dd>{formatDateTimeFull(selected.expiresAt)}</dd>
                    </div>
                    <div>
                      <dt>Уже использован</dt>
                      <dd>
                        {selected.useCount || 0} {pluralRu(selected.useCount || 0, 'раз', 'раза', 'раз')}
                      </dd>
                    </div>
                  </dl>
                  {!selectedExpired && selected.qrDataUrl && (
                    <div className="code-preview__actions">
                      <a className="btn btn-primary btn-sm" href={selected.qrDataUrl} download={`station-code-${selected.code}.png`}>
                        <Download size={16} /> Скачать QR
                      </a>
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => printCode(selected)}>
                        <Printer size={16} /> Печать
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <p className="code-preview__hint">
                {selectedExpired ? (
                  <>
                    <TriangleAlert size={15} /> Код больше не принимается участниками. Сгенерируйте новый — он будет действовать
                    ещё 30 минут.
                  </>
                ) : (
                  <>
                    <Info size={15} /> Покажите QR на экране или распечатайте. Участник сканирует его камерой приложения либо
                    вводит шесть цифр вручную.
                  </>
                )}
              </p>
            </>
          ) : loading ? (
            <div className="code-preview__empty">
              <div className="spinner" aria-hidden="true" />
              <p>Загружаем ваши коды…</p>
            </div>
          ) : (
            <div className="code-preview__empty">
              <div className="code-preview__empty-icon"><QrCode size={40} /></div>
              <h4>Кодов пока нет</h4>
              <p>Выберите станцию выше и нажмите «Сгенерировать код на 30 минут». Новый QR появится здесь.</p>
            </div>
          )}
        </section>

        <section className="admin-card codes-list-card">
          <div className="admin-card__head">
            <div>
              <div className="eyebrow">Только ваши коды</div>
              <h3>Активные коды</h3>
            </div>
            <div className="codes-list-card__head-right">
              <span className="count-pill">{activeCodesCount}</span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => void fetchCodes(true)}
                aria-label="Обновить список кодов"
                title="Обновить список"
              >
                <RefreshCw size={17} />
              </button>
            </div>
          </div>

          {loadError && (
            <div className="alert alert--error" role="alert">
              <TriangleAlert size={17} /> <span>{loadError}</span>
            </div>
          )}

          {loading ? (
            <div className="codes-list__skeletons" aria-hidden="true">
              <span /> <span /> <span />
            </div>
          ) : codes.length === 0 ? (
            <div className="admin-empty">
              <QrCode size={30} />
              <b>Активных кодов нет</b>
              <p>Сгенерируйте первый код — он появится в этом списке и в предпросмотре слева.</p>
            </div>
          ) : (
            <div className="codes-list">
              {codes.map((item) => {
                const expired = new Date(item.expiresAt).getTime() <= now;
                const station = item.station || codeStations.find((candidate) => candidate.id === item.stationId);
                return (
                  <div key={item.id} className={`code-row ${selected?.id === item.id ? 'is-selected' : ''} ${expired ? 'is-expired' : ''}`}>
                    <button type="button" className="code-row__main" onClick={() => setSelected(item)} aria-pressed={selected?.id === item.id}>
                      <span className="code-row__icon">
                        <StationIcon icon={station?.icon || 'star'} size={19} />
                      </span>
                      <span className="code-row__text">
                        <b>{station?.name || 'Станция'}</b>
                        <small>
                          {formatShortDate(item.createdAt, true)} · использован {item.useCount || 0}{' '}
                          {pluralRu(item.useCount || 0, 'раз', 'раза', 'раз')}
                        </small>
                      </span>
                      <span className="code-row__right">
                        <strong>{groupStationCode(item.code)}</strong>
                        <span className={`code-row__timer ${expired ? 'is-expired' : ''}`}>
                          <Clock3 size={13} /> {expired ? 'истёк' : formatCountdown(item.expiresAt, now)}
                        </span>
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <div className="codes-list-card__foot">
            <CheckCircle2 size={15} />
            <span>Коды очищаются автоматически через 30 минут после генерации.</span>
          </div>
        </section>
      </div>
    </div>
  );
}
