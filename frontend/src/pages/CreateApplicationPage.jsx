import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { LoanApplicationForm } from '../components/applications/LoanApplicationForm';
import { PageHeader } from '../components/common';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { formatApiError } from '../services/apiClient';
import { createApplicationRequest } from '../services/applicationService';

export function CreateApplicationPage() {
  useDocumentTitle('New Loan Application');
  const navigate = useNavigate();

  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState('');
  const [serverFieldErrors, setServerFieldErrors] = useState({});

  const handleSubmit = async (payload) => {
    setSubmitting(true);
    setServerError('');
    setServerFieldErrors({});

    try {
      const created = await createApplicationRequest(payload);
      navigate(`/applications/${created.id}`, {
        replace: true,
        state: { feedback: `Application ${created.applicationId} created successfully.` },
      });
    } catch (err) {
      const details = err?.response?.data?.error?.details;
      if (details && typeof details === 'object') {
        setServerFieldErrors(details);
      }
      setServerError(formatApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <Link
        to="/applications"
        className="mb-3 inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary hover:text-ink"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to Applications
      </Link>

      <PageHeader
        title="New Loan Application"
        description="Submit a borrower intake record. A unique application ID (FR-YYYY-XXXXXX) will be generated automatically."
      />

      <LoanApplicationForm
        mode="create"
        submitting={submitting}
        serverError={serverError}
        serverFieldErrors={serverFieldErrors}
        onSubmit={handleSubmit}
        onCancel={() => navigate('/applications')}
      />
    </div>
  );
}
