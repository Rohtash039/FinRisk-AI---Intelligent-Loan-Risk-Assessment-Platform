import { Link } from 'react-router-dom';
import { Compass } from 'lucide-react';
import { EmptyState } from '../components/common';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

export function NotFoundPage() {
  useDocumentTitle('Page Not Found');

  return (
    <EmptyState
      icon={Compass}
      title="Page not found"
      description="The route you requested does not exist in the FinRisk AI workspace."
      action={
        <Link
          to="/"
          className="inline-flex items-center rounded-md bg-accent px-4 py-2 text-xs font-medium text-white shadow-card transition-colors hover:bg-accent-hover"
        >
          Return to Overview
        </Link>
      }
    />
  );
}
