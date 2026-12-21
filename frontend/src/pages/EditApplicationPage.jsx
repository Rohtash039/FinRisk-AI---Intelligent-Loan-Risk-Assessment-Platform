import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { LoanApplicationForm } from '../components/applications/LoanApplicationForm';
import { ErrorState, LoadingState, PageHeader } from '../components/common';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { formatApiError } from '../services/apiClient';
import {
  getApplicationByIdRequest,
  updateApplicationRequest,
} from '../services/applicationService';

export function EditApplicationPage() {
  const { id } = useParams();
  const navigate = useNavigate();

  const [application, setApplication] = useState(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [serverError, setServerError] = useState('');
  const [serverFieldErrors, setServerFieldErrors] = useState({});

  useDocumentTitle(
    application?.applicationId ? `Edit ${application.applicationId}` : 'Edit Application'
  );

  const loadApplication = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const data = await getApplicationByIdRequest(id);
      setApplication(data);
    } catch (err) {
      setLoadError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadApplication();
  }, [loadApplication]);

  const handleSubmit = async (payload) => {
    setSubmitting(true);
    setServerError('');
    setServerFieldErrors({});

    try {
      const updated = await updateApplicationRequest(id, payload);
      navigate(`/applications/${updated.id}`, {
        replace: true,
        state: { feedback: `Application ${updated.applicationId} updated successfully.` },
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

  if (loading) {
    return <LoadingState label="Loading application..." compact />;
  }

  if (loadError) {
    return (
      <div>
        <Link
          to="/applications"
          className="mb-4 inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Applications
        </Link>
        <ErrorState title="Unable to load application" message={loadError} onRetry={loadApplication} />
      </div>
    );
  }

  return (
    <div>
      <Link
        to={`/applications/${id}`}
        className="mb-3 inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary hover:text-ink"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to {application.applicationId}
      </Link>

      <PageHeader
        title={`Edit ${application.applicationId}`}
        description="Update borrower details, financial figures, analyst notes, or permitted status transitions."
      />

      <LoanApplicationForm
        mode="edit"
        initialData={application}
        submitting={submitting}
        serverError={serverError}
        serverFieldErrors={serverFieldErrors}
        onSubmit={handleSubmit}
        onCancel={() => navigate(`/applications/${id}`)}
      />
    </div>
  );
}
