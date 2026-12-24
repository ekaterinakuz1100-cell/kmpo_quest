import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: 'День открытых дверей — Колледж Президентской академии',
    template: '%s — Колледж Президентской академии',
  },
  description:
    'Маршрут дня открытых дверей Колледжа Президентской академии: направления и программы, расписание, пять этапов с кодами и мерч. Без регистрации и персональных данных.',
  applicationName: 'Колледж Президентской академии — День открытых дверей',
  icons: {
    icon: [
      { url: '/brand/favicon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/brand/favicon-64.png', sizes: '64x64', type: 'image/png' },
      { url: '/brand/favicon.png', sizes: '256x256', type: 'image/png' },
    ],
    apple: [{ url: '/brand/favicon-180.png', sizes: '180x180', type: 'image/png' }],
  },
  openGraph: {
    title: 'День открытых дверей — Колледж Президентской академии',
    description:
      'Собери 5 кодов на станциях, узнай направления и программы, забери мерч. Управление, ответственность, системное мышление.',
    locale: 'ru_RU',
    type: 'website',
  },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#2A344F',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  );
}
