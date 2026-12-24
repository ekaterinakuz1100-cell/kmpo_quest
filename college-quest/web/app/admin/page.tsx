import type { Metadata } from 'next';
import { AdminApp } from '@/components/admin/AdminApp';

export const metadata: Metadata = {
  title: 'Панель организатора',
  description: 'Генерация кодов станций, прогресс участников, контент и аналитика мероприятия.',
};

export default function AdminPage() {
  return <AdminApp />;
}
