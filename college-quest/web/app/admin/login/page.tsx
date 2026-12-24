import type { Metadata } from 'next';
import { AdminLogin } from '@/components/admin/AdminLogin';

export const metadata: Metadata = {
  title: 'Вход в панель организатора',
  description: 'Вход в панель организатора дня открытых дверей по специальному коду.',
};

export default function AdminLoginPage() {
  return <AdminLogin />;
}
