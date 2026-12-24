'use client';

import { useEffect, useId, useRef } from 'react';

interface QrCameraProps {
  active: boolean;
  onDecoded: (text: string) => void;
  onError: (message: string) => void;
  className?: string;
}

function describeCameraError(error: unknown): string {
  const name = (error as { name?: string })?.name || '';
  const text = String((error as { message?: string })?.message || '');
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || /permission|denied/i.test(text)) {
    return 'Нет доступа к камере. Разрешите доступ в настройках браузера или введите цифровой код вручную.';
  }
  if (name === 'NotFoundError' || /no camera|not found|requested device/i.test(text)) {
    return 'Камера не найдена. Введите цифровой код вручную.';
  }
  if (name === 'NotReadableError' || /not readable|could not start video/i.test(text)) {
    return 'Камера занята другим приложением. Закройте его или введите код вручную.';
  }
  if (/secure context|https/i.test(text)) {
    return 'Камера доступна только по HTTPS или на localhost. Введите цифровой код вручную.';
  }
  return 'Не удалось запустить камеру. Введите цифровой код вручную.';
}

/**
 * Встроенный сканер QR через камеру (html5-qrcode). Никаких сторонних сайтов и приложений.
 * Компонент запускает камеру только когда active=true и корректно освобождает её при закрытии.
 */
export function QrCamera({ active, onDecoded, onError, className = '' }: QrCameraProps) {
  const reactId = useId();
  const regionId = `qr-reader-${reactId.replace(/[^a-zA-Z0-9]/g, '')}`;
  const onDecodedRef = useRef(onDecoded);
  const onErrorRef = useRef(onError);
  onDecodedRef.current = onDecoded;
  onErrorRef.current = onError;

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let scanner: any = null;
    let started = false;
    let lastDecodedAt = 0;

    const stopScanner = async () => {
      if (!scanner) return;
      const current = scanner;
      scanner = null;
      try {
        if (started) await current.stop();
      } catch {
        // Камера уже остановлена.
      }
      try {
        current.clear();
      } catch {
        // ignore
      }
    };

    const start = async () => {
      try {
        const mod: any = await import('html5-qrcode');
        const Html5QrcodeClass = mod.Html5Qrcode ?? mod.default?.Html5Qrcode;
        if (!Html5QrcodeClass) throw new Error('Html5Qrcode is not available');
        if (cancelled) return;
        scanner = new Html5QrcodeClass(regionId, { verbose: false });
        const config = {
          fps: 10,
          qrbox: (width: number, height: number) => {
            const size = Math.max(140, Math.floor(Math.min(width, height) * 0.72));
            return { width: size, height: size };
          },
          aspectRatio: 1,
          disableFlip: false,
        };
        await scanner.start(
          { facingMode: 'environment' },
          config,
          (decodedText: string) => {
            const now = Date.now();
            if (now - lastDecodedAt < 1300) return;
            lastDecodedAt = now;
            onDecodedRef.current(decodedText);
          },
          () => {
            // Промежуточные ошибки распознавания кадра не являются ошибкой камеры.
          },
        );
        started = true;
        if (cancelled) await stopScanner();
      } catch (error) {
        if (cancelled) return;
        await stopScanner();
        onErrorRef.current(describeCameraError(error));
      }
    };

    void start();
    return () => {
      cancelled = true;
      void stopScanner();
    };
  }, [active, regionId]);

  return (
    <div className={`qr-camera ${className}`}>
      <div id={regionId} className="qr-camera__viewport" />
      {active && (
        <div className="qr-camera__hint" aria-hidden="true">
          <span>Наведите камеру на QR-код станции</span>
        </div>
      )}
    </div>
  );
}
