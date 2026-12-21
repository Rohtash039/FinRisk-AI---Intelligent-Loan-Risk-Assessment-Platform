import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  Loader2,
  Pencil,
  Play,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { ShapContributionChart } from '../components/assessments/ShapContributionChart';
import {
  ConfirmDialog,
  ErrorState,
  LoadingState,
  PageHeader,
  RiskBadge,
  StatusBadge,
} from '../components/common';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { formatApiError } from '../services/apiClient';
import {
  deleteApplicationRequest,
  getApplicationByIdRequest,
} from '../services/applicationService';
import {
  createAssessmentRequest,
  getApplicationAssessmentsRequest,
} from '../services/assessmentService';
import {
  EMPLOYMENT_LABELS,
  PURPOSE_LABELS,
  formatCurrency,
  formatDateTime,
} from '../utils/applicationConstants';

function DetailItem({ label, value, mono = false }) {
  return (
    <div>
      <dt className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
        {label}
      </dt>
      <dd className={`mt-1 text-sm font-medium text-ink ${mono ? 'font-mono' : 'tabular-nums'}`}>
        {value ?? '—'}
      </dd>
    </div>
  );
}

export function ApplicationDetailPage() {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();

  const [application, setApplication] = useState(null);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [assessError, setAssessError] = useState('');
  const [feedback, setFeedback] = useState(location.state?.feedback || '');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [assessing, setAssessing] = useState(false);

  useDocumentTitle(application?.applicationId || 'Application Details');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [appData, historyData] = await Promise.all([
        getApplicationByIdRequest(id),
        getApplicationAssessmentsRequest(id).catch(() => ({ assessments: [] })),
      ]);
      setApplication(appData);
      setHistory(historyData?.assessments || []);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleRunAssessment = async () => {
    setAssessing(true);
    setAssessError('');
    setFeedback('');

    try {
      const created = await createAssessmentRequest(id);
      setHistory((prev) => [created, ...prev]);
      setFeedback(
        `Risk assessment #${created.assessmentNumber} completed (${(
          created.defaultProbability * 100
        ).toFixed(2)}% default probability, ${created.modelVersion}).`
      );
    } catch (err) {
      setAssessError(formatApiError(err));
    } finally {
      setAssessing(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    setError('');
    setFeedback('');

    try {
      await deleteApplicationRequest(id);
      navigate('/applications', { replace: true });
    } catch (err) {
      setError(formatApiError(err));
      setConfirmOpen(false);
      setDeleting(false);
    }
  };

  if (loading) {
    return (
      <LoadingState
        label="Loading application..."
        description="Fetching borrower details and assessment history from MongoDB Atlas."
      />
    );
  }

  if (error && !application) {
    return (
      <div>
        <Link
          to="/applications"
          className="mb-4 inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Applications
        </Link>
        <ErrorState title="Could not load application" message={error} onRetry={loadAll} />
      </div>
    );
  }

  const dtiRatio =
    application?.financial?.monthlyIncome > 0
      ? ((application.financial.monthlyDebtPayment / application.financial.monthlyIncome) * 100).toFixed(1)
      : '0.0';
  const latestAssessment = history[0] || null;
  const canAssess = application.status !== 'withdrawn';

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
        title={application.applicationId}
        description={`${application.applicant.fullName} · ${PURPOSE_LABELS[application.loan.loanPurpose] || application.loan.loanPurpose} Loan`}
        badge={<StatusBadge status={application.status} />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!canAssess || assessing}
              onClick={handleRunAssessment}
              title={canAssess ? 'Run XGBoost + SHAP assessment' : 'Withdrawn applications cannot be assessed'}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-xs font-semibold text-white shadow-sm hover:bg-accent-hover disabled:opacity-50"
            >
              {assessing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              {assessing ? 'Scoring...' : 'Run Assessment'}
            </button>
            <Link
              to={`/applications/${application.id}/edit`}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3.5 text-xs font-medium text-ink shadow-card hover:bg-subtle"
            >
              <Pencil className="h-3.5 w-3.5" />
              Edit
            </Link>
            <button
              type="button"
              onClick={() => setConfirmOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-risk-high-border bg-surface px-3.5 text-xs font-medium text-risk-high shadow-card hover:bg-risk-high-bg"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
          </div>
        }
      />

      {feedback ? (
        <div
          role="status"
          className="mb-5 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      ) : null}

      {assessError ? (
        <div className="mb-5">
          <ErrorState
            title="Risk assessment failed"
            message={assessError}
            onRetry={canAssess ? handleRunAssessment : null}
            compact
          />
        </div>
      ) : null}

      {error ? (
        <div className="mb-5">
          <ErrorState title="Action failed" message={error} compact />
        </div>
      ) : null}

      {/* Latest Risk Assessment & SHAP Section */}
      <section className="mb-5 rounded-2xl border border-line bg-surface p-6 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-5 w-5 text-accent" />
            <div>
              <h2 className="text-[15px] font-semibold text-ink">ML Risk Assessment &amp; SHAP</h2>
              <p className="text-xs text-ink-muted">
                {latestAssessment
                  ? `Latest run #${latestAssessment.assessmentNumber} · ${latestAssessment.modelName} ${latestAssessment.modelVersion} · ${formatDateTime(latestAssessment.assessedAt)}`
                  : 'No assessments recorded for this application yet.'}
              </p>
            </div>
          </div>

          {latestAssessment ? (
            <div className="flex items-center gap-2.5">
              <span className="text-lg font-bold tabular-nums text-ink">
                {(latestAssessment.defaultProbability * 100).toFixed(2)}%
              </span>
              <RiskBadge
                tier={latestAssessment.riskLabel === 'high_risk' ? 'high' : 'low'}
                label={latestAssessment.riskLabel === 'high_risk' ? 'High Risk' : 'Low Risk'}
              />
              <Link
                to={`/assessments/${latestAssessment.id}`}
                className="rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-subtle"
              >
                Full Report
              </Link>
            </div>
          ) : null}
        </div>

        {latestAssessment ? (
          <div className="mt-4">
            <ShapContributionChart
              contributions={latestAssessment.explanation?.contributions || []}
              height={265}
            />
            {history.length > 1 ? (
              <div className="mt-4 border-t border-line pt-3">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                  Previous Runs ({history.length} total)
                </p>
                <div className="flex flex-wrap gap-2">
                  {history.map((run) => (
                    <Link
                      key={run.id}
                      to={`/assessments/${run.id}`}
                      className="rounded-lg border border-line bg-canvas px-3 py-1.5 text-xs text-ink-secondary hover:border-accent hover:text-accent"
                    >
                      Run #{run.assessmentNumber}: {(run.defaultProbability * 100).toFixed(1)}% ({run.modelVersion})
                    </Link>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="mt-4 rounded-xl border border-dashed border-line-strong bg-canvas px-4 py-4 text-xs text-ink-secondary">
            {canAssess
              ? 'Click "Run Assessment" to score this application with XGBoost v1.0.0 and persist exact TreeSHAP explanations.'
              : 'This application is withdrawn and cannot be scored.'}
          </div>
        )}
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="rounded-2xl border border-line bg-surface p-6 shadow-card">
          <h2 className="text-[15px] font-semibold text-ink">Applicant Details</h2>
          <dl className="mt-4 grid gap-4 sm:grid-cols-2">
            <DetailItem label="Full Name" value={application.applicant.fullName} />
            <DetailItem label="Email Address" value={application.applicant.email} />
            <DetailItem label="Phone Number" value={application.applicant.phoneNumber} />
            <DetailItem
              label="Employment Type"
              value={
                EMPLOYMENT_LABELS[application.employment.employmentType] ||
                application.employment.employmentType
              }
            />
            <DetailItem
              label="Employer"
              value={application.employment.employerName || 'Not provided'}
            />
            <DetailItem
              label="Employment Duration"
              value={`${application.employment.employmentYears} years`}
            />
          </dl>
        </section>

        <section className="rounded-2xl border border-line bg-surface p-6 shadow-card">
          <h2 className="text-[15px] font-semibold text-ink">Loan Information</h2>
          <dl className="mt-4 grid gap-4 sm:grid-cols-2">
            <DetailItem
              label="Requested Amount"
              value={formatCurrency(application.loan.requestedLoanAmount)}
            />
            <DetailItem
              label="Loan Purpose"
              value={PURPOSE_LABELS[application.loan.loanPurpose] || application.loan.loanPurpose}
            />
            <DetailItem label="Loan Term" value={`${application.loan.loanTermMonths} months`} />
            <DetailItem label="Application ID" value={application.applicationId} mono />
            <DetailItem label="Created" value={formatDateTime(application.createdAt)} />
            <DetailItem label="Last Updated" value={formatDateTime(application.updatedAt)} />
          </dl>
        </section>

        <section className="rounded-2xl border border-line bg-surface p-6 shadow-card">
          <h2 className="text-[15px] font-semibold text-ink">Financial Profile</h2>
          <dl className="mt-4 grid gap-4 sm:grid-cols-2">
            <DetailItem
              label="Annual Income"
              value={formatCurrency(application.financial.annualIncome)}
            />
            <DetailItem
              label="Monthly Income"
              value={formatCurrency(application.financial.monthlyIncome)}
            />
            <DetailItem
              label="Existing Debt"
              value={formatCurrency(application.financial.existingDebt)}
            />
            <DetailItem
              label="Monthly Debt Payment"
              value={formatCurrency(application.financial.monthlyDebtPayment)}
            />
            <DetailItem label="Debt-to-Income (DTI)" value={`${dtiRatio}%`} />
          </dl>
        </section>

        <section className="rounded-2xl border border-line bg-surface p-6 shadow-card">
          <h2 className="text-[15px] font-semibold text-ink">Credit History</h2>
          <dl className="mt-4 grid gap-4 sm:grid-cols-2">
            <DetailItem label="Credit Score" value={application.credit.creditScore} />
            <DetailItem
              label="Credit History"
              value={`${application.credit.creditHistoryYears} years`}
            />
            <DetailItem label="Previous Defaults" value={application.credit.previousDefaults} />
            <DetailItem label="Late Payments" value={application.credit.latePayments} />
          </dl>
        </section>
      </div>

      <section className="mt-5 rounded-2xl border border-line bg-surface p-6 shadow-card">
        <h2 className="text-[15px] font-semibold text-ink">Analyst Notes</h2>
        <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-ink-secondary">
          {application.analystNotes || 'No analyst notes recorded for this application.'}
        </p>
      </section>

      <ConfirmDialog
        open={confirmOpen}
        title="Delete loan application?"
        description={`Application ${application.applicationId} will be soft-deleted and hidden from active lists and dashboard metrics.`}
        confirmLabel="Delete Application"
        loading={deleting}
        onConfirm={handleDelete}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
