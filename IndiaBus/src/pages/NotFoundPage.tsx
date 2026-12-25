import { Link } from 'react-router-dom';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

export function NotFoundPage() {
  useDocumentTitle('Page Not Found');
  return (
    <div className="max-w-lg mx-auto py-16 text-center space-y-4">
      <h1 className="text-3xl font-bold" style={{ color: 'var(--text-primary)' }}>
        Page not found
      </h1>
      <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
        The address you opened does not match any IndiaBus page.
      </p>
      <div className="flex flex-wrap justify-center gap-3 pt-2">
        <Link to="/" className="ui-btn-primary px-5 py-2 text-sm no-underline">
          Go to Home
        </Link>
        <Link to="/live-map" className="ui-btn px-5 py-2 text-sm font-semibold no-underline">
          Open Live Map
        </Link>
      </div>
    </div>
  );
}
