import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="not-found">
      <img src="/brand/logo-blue.webp" alt="Колледж Президентской академии" className="not-found__logo" />
      <div className="not-found__code">404</div>
      <h1>Страница не найдена</h1>
      <p>Возможно, ссылка устарела. Вернись к маршруту — там всё самое интересное.</p>
      <Link href="/" className="btn btn-primary btn-lg">
        На главную
      </Link>
    </main>
  );
}
