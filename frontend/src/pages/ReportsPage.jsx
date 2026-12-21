import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
} from '../components/common';
import { useAuth } from '../context/AuthContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { listApplicationsRequest } from '../services/applicationService';
import { listAssessmentsRequest } from '../services/assessmentService';
import {
  REPORT_TYPE_LABELS,
  deleteReportRequest,
  downloadReportFileRequest,
  exportCsvRequest,
  generateCreditMemoReportRequest,
  generateRiskAssessmentReportRequest,
  listReportsRequest,
} from '../services/reportService';

function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateTime(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

export function ReportsPage() {
  useDocumentTitle('Reports');
  const { user } = useAuth();

  const [reports, setReports] = useState([]);
  const [loadingReports, setLoadingReports] = useState(true);
  const [reportsError, setReportsError] = useState('');

  const [assessments, setAssessments] = useState([]);
  const [applications, setApplications] = useState([]);
  const [selectedAssessmentId, setSelectedAssessmentId] = useState('');
  const [selectedApplicationId, setSelectedApplicationId] = useState('');
  const [includePolicyEvidence, setIncludePolicyEvidence] = useState(true);
  const [policyQuery, setPolicyQuery] = useState('');

  const [generatingAssessmentPdf, setGeneratingAssessmentPdf] = useState(false);
  const [generatingMemoPdf, setGeneratingMemoPdf] = useState(false);
  const [exportingKind, setExportingKind] = useState('');
  const [downloadingId, setDownloadingId] = useState('');

  const [banner, setBanner] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const loadWorkspace = useCallback(async () => {
    setLoadingReports(true);
    setReportsError('');
    try {
      const [reportsData, assessmentsData, appsData] = await Promise.all([
        listReportsRequest({ page: 1, limit: 30 }),
        listAssessmentsRequest({ page: 1, limit: 50 }).catch(() => ({ assessments: [] })),
        listApplicationsRequest({ page: 1, limit: 50 }).catch(() => ({ applications: [] })),
      ]);
      setReports(reportsData?.reports || []);
      const assessList = assessmentsData?.assessments || [];
      const appList = appsData?.applications || [];
      setAssessments(assessList);
      setApplications(appList);
      if (assessList.length > 0 && !selectedAssessmentId) {
        setSelectedAssessmentId(assessList[0].id);
      }
      if (appList.length > 0 && !selectedApplicationId) {
        setSelectedApplicationId(appList[0].id);
      }
    } catch (err) {
      setReportsError(err?.response?.data?.error?.message || 'Unable to load compliance reports.');
    } finally {
      setLoadingReports(false);
    }
  }, [selectedAssessmentId, selectedApplicationId]);

  useEffect(() => {
    loadWorkspace();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const showNotice = (type, message) => {
    setBanner({ type, message });
  };

  const handleGenerateAssessmentReport = async (e) => {
    e.preventDefault();
    if (!selectedAssessmentId || generatingAssessmentPdf) return;
    setGeneratingAssessmentPdf(true);
    setBanner(null);
    try {
      const created = await generateRiskAssessmentReportRequest(selectedAssessmentId);
      setReports((prev) => [created, ...prev]);
      showNotice('success', `Generated PDF report ${created.reportId} and stored securely in GridFS.`);
    } catch (err) {
      showNotice(
        'error',
        err?.response?.data?.error?.message || 'Failed to generate risk assessment PDF.'
      );
    } finally {
      setGeneratingAssessmentPdf(false);
    }
  };

  const handleGenerateCreditMemo = async (e) => {
    e.preventDefault();
    if (!selectedApplicationId || generatingMemoPdf) return;
    setGeneratingMemoPdf(true);
    setBanner(null);
    try {
      const created = await generateCreditMemoReportRequest({
        applicationId: selectedApplicationId,
        includePolicyEvidence,
        policyQuery,
      });
      setReports((prev) => [created, ...prev]);
      const citCount = created.metadata?.citationCount ?? 0;
      showNotice(
        'success',
        `Generated Credit Memo ${created.reportId} (${citCount} policy citation${citCount === 1 ? '' : 's'} attached).`
      );
    } catch (err) {
      showNotice(
        'error',
        err?.response?.data?.error?.message || 'Failed to generate financial credit memo.'
      );
    } finally {
      setGeneratingMemoPdf(false);
    }
  };

  const handleDownloadReport = async (report) => {
    setDownloadingId(report.id);
    setBanner(null);
    try {
      const filename = await downloadReportFileRequest(report);
      showNotice('success', `Downloaded ${filename}.`);
    } catch (err) {
      showNotice('error', err?.response?.data?.error?.message || 'Failed to download report.');
    } finally {
      setDownloadingId('');
    }
  };

  const handleExportCsv = async (kind) => {
    setExportingKind(kind);
    setBanner(null);
    try {
      const { filename, rowCount } = await exportCsvRequest(kind);
      showNotice('success', `Exported ${rowCount} sanitized row(s) to ${filename}.`);
    } catch (err) {
      showNotice('error', err?.response?.data?.error?.message || 'CSV export failed.');
    } finally {
      setExportingKind('');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await deleteReportRequest(deleteTarget.id);
      setReports((prev) => prev.filter((r) => r.id !== deleteTarget.id));
      showNotice('success', `Deleted report ${deleteTarget.reportId} and removed stored file.`);
      setDeleteTarget(null);
    } catch (err) {
      showNotice('error', err?.response?.data?.error?.message || 'Unable to delete report.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports & Compliance Exports"
        description="Generate audit-ready PDF risk assessment reports, citation-backed credit memos, and formula-safe CSV exports."
        actions={
          <button
            type="button"
            onClick={loadWorkspace}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-2 text-xs font-medium text-ink hover:bg-canvas"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        }
      />

      {banner && (
        <div
          role={banner.type === 'error' ? 'alert' : 'status'}
          className={`flex items-start gap-2.5 rounded-lg border px-4 py-3 text-xs ${
            banner.type === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          {banner.type === 'error' ? (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span>{banner.message}</span>
        </div>
      )}

      {/* PDF Generation Cards */}
      <div className="grid gap-4 lg:grid-cols-2">
        <form
          onSubmit={handleGenerateAssessmentReport}
          className="rounded-xl border border-line bg-surface p-5 shadow-card"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
                <FileText className="h-4 w-4 text-accent" />
                Credit Risk Assessment Report (PDF)
              </h2>
              <p className="mt-1 text-xs text-ink-secondary">
                Exports a persisted XGBoost v1.0.0 assessment with TreeSHAP factors and calibrated
                vs. uncalibrated log-odds disclosures.
              </p>
            </div>
          </div>

          <div className="mt-4 space-y-3">
            <div>
              <label
                htmlFor="assessment-select"
                className="block text-xs font-medium text-ink-secondary"
              >
                Persisted Risk Assessment
              </label>
              <select
                id="assessment-select"
                value={selectedAssessmentId}
                onChange={(e) => setSelectedAssessmentId(e.target.value)}
                disabled={assessments.length === 0}
                className="mt-1 w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink focus:border-accent focus:bg-surface focus:outline-none disabled:opacity-60"
              >
                {assessments.length === 0 ? (
                  <option value="">No persisted risk assessments available</option>
                ) : (
                  assessments.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.applicationId} · #{a.assessmentNumber} ·{' '}
                      {a.riskLabel === 'high_risk' ? 'High Risk' : 'Low Risk'} (
                      {(Number(a.defaultProbability) * 100).toFixed(1)}%)
                    </option>
                  ))
                )}
              </select>
            </div>

            <button
              type="submit"
              disabled={!selectedAssessmentId || generatingAssessmentPdf}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-white hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {generatingAssessmentPdf ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FileText className="h-3.5 w-3.5" />
              )}
              {generatingAssessmentPdf ? 'Generating PDF...' : 'Generate Assessment PDF'}
            </button>
          </div>
        </form>

        <form
          onSubmit={handleGenerateCreditMemo}
          className="rounded-xl border border-line bg-surface p-5 shadow-card"
        >
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
              <ShieldCheck className="h-4 w-4 text-accent" />
              Financial Credit Memo (PDF)
            </h2>
            <p className="mt-1 text-xs text-ink-secondary">
              Separates model-generated risk analysis, retrieved policy evidence (Atlas Vector
              Search), and analyst notes.
            </p>
          </div>

          <div className="mt-4 space-y-3">
            <div>
              <label
                htmlFor="application-select"
                className="block text-xs font-medium text-ink-secondary"
              >
                Loan Application
              </label>
              <select
                id="application-select"
                value={selectedApplicationId}
                onChange={(e) => setSelectedApplicationId(e.target.value)}
                disabled={applications.length === 0}
                className="mt-1 w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink focus:border-accent focus:bg-surface focus:outline-none disabled:opacity-60"
              >
                {applications.length === 0 ? (
                  <option value="">No loan applications available</option>
                ) : (
                  applications.map((app) => (
                    <option key={app.id} value={app.id}>
                      {app.applicationId} · ${Number(app.loan?.requestedLoanAmount || 0).toLocaleString()} ·{' '}
                      {app.loan?.loanPurpose}
                    </option>
                  ))
                )}
              </select>
            </div>

            <label className="flex items-center gap-2 text-xs text-ink-secondary">
              <input
                type="checkbox"
                checked={includePolicyEvidence}
                onChange={(e) => setIncludePolicyEvidence(e.target.checked)}
                className="rounded border-line text-accent focus:ring-accent"
              />
              Attach relevant Knowledge Base policy citations (if available)
            </label>

            {includePolicyEvidence && (
              <input
                type="text"
                value={policyQuery}
                onChange={(e) => setPolicyQuery(e.target.value)}
                placeholder="Optional policy search phrasing (e.g. DTI threshold & liquidity reserves)"
                className="w-full rounded-lg border border-line bg-canvas px-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:bg-surface focus:outline-none"
              />
            )}

            <button
              type="submit"
              disabled={!selectedApplicationId || generatingMemoPdf}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-white hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {generatingMemoPdf ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5" />
              )}
              {generatingMemoPdf ? 'Building Credit Memo...' : 'Generate Credit Memo PDF'}
            </button>
          </div>
        </form>
      </div>

      {/* Secure CSV Exports */}
      <section className="rounded-xl border border-line bg-surface p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-ink">Sanitized CSV Exports</h2>
            <p className="mt-0.5 text-xs text-ink-secondary">
              Formula-injection protected, PII-minimized exports scoped to{' '}
              {user?.role === 'admin' ? 'all portfolio records (Admin)' : 'your authorized records'}.
            </p>
          </div>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {[
            {
              key: 'assessments',
              title: 'Risk Assessment History',
              desc: 'Model version, probabilities, thresholds, credit score & SHAP base value.',
            },
            {
              key: 'applications',
              title: 'Loan Applications Summary',
              desc: 'Non-PII financial/credit fields & status (omits email/phone).',
            },
            {
              key: 'portfolio',
              title: 'Portfolio Risk Summary',
              desc: 'Aggregated counts, loan volume & average default probability.',
            },
          ].map((item) => (
            <div
              key={item.key}
              className="flex flex-col justify-between rounded-lg border border-line bg-canvas/50 p-3.5"
            >
              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                  <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
                  {item.title}
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-ink-secondary">{item.desc}</p>
              </div>
              <button
                type="button"
                onClick={() => handleExportCsv(item.key)}
                disabled={Boolean(exportingKind)}
                className="mt-3 inline-flex items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-canvas disabled:opacity-50"
              >
                {exportingKind === item.key ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                Export CSV
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Generated Report History */}
      <section className="rounded-xl border border-line bg-surface shadow-card">
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <h2 className="text-sm font-semibold text-ink">Generated Reports History</h2>
          <span className="font-mono text-xs text-ink-muted">{reports.length}</span>
        </div>

        <div className="p-5">
          {loadingReports ? (
            <LoadingState compact label="Loading generated reports..." />
          ) : reportsError ? (
            <ErrorState compact message={reportsError} onRetry={loadWorkspace} />
          ) : reports.length === 0 ? (
            <EmptyState
              icon={FileText}
              title="No PDF reports generated yet"
              description="Generate a Credit Risk Assessment Report or Financial Credit Memo above to persist a private PDF stored in MongoDB GridFS."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-xs">
                <thead className="border-b border-line text-[11px] uppercase tracking-wide text-ink-muted">
                  <tr>
                    <th className="py-2.5 pr-3">Report ID</th>
                    <th className="py-2.5 pr-3">Title & Type</th>
                    <th className="py-2.5 pr-3">Application</th>
                    <th className="py-2.5 pr-3">Size</th>
                    <th className="py-2.5 pr-3">Generated</th>
                    <th className="py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {reports.map((report) => (
                    <tr key={report.id} className="hover:bg-canvas/50">
                      <td className="py-3 pr-3 font-mono font-medium text-ink">
                        {report.reportId}
                      </td>
                      <td className="py-3 pr-3">
                        <div className="font-medium text-ink">{report.title}</div>
                        <div className="mt-0.5 text-[11px] text-ink-muted">
                          {REPORT_TYPE_LABELS[report.reportType] || report.reportType}
                          {typeof report.metadata?.citationCount === 'number'
                            ? ` · ${report.metadata.citationCount} citations`
                            : ''}
                        </div>
                      </td>
                      <td className="py-3 pr-3 font-mono text-ink-secondary">
                        {report.applicationId || '—'}
                      </td>
                      <td className="py-3 pr-3 font-mono text-ink-secondary">
                        {formatBytes(report.sizeBytes)}
                      </td>
                      <td className="py-3 pr-3 text-ink-secondary">
                        {formatDateTime(report.createdAt)}
                      </td>
                      <td className="py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleDownloadReport(report)}
                            disabled={downloadingId === report.id}
                            className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-canvas disabled:opacity-50"
                          >
                            {downloadingId === report.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Download className="h-3 w-3" />
                            )}
                            Download
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(report)}
                            aria-label={`Delete report ${report.reportId}`}
                            className="rounded-md p-1.5 text-ink-muted hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Compliance Report"
        description={
          deleteTarget
            ? `Delete "${deleteTarget.title}" (${deleteTarget.reportId})? The stored PDF will be permanently removed from private GridFS storage.`
            : ''
        }
        confirmLabel="Delete Report"
        danger
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => !deleting && setDeleteTarget(null)}
      />
    </div>
  );
}
