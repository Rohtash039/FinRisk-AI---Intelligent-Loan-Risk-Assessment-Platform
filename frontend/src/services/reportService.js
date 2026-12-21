import { apiClient, API_BASE_URL } from './apiClient';

export const REPORT_TYPE_LABELS = {
  risk_assessment_pdf: 'Risk Assessment PDF',
  credit_memo_pdf: 'Credit Memo PDF',
  assessments_csv: 'Assessments CSV',
  applications_csv: 'Applications CSV',
  portfolio_csv: 'Portfolio CSV',
};

const extractFilename = (disposition, fallback) => {
  if (!disposition) return fallback;
  const match = disposition.match(/filename="?([^"]+)"?/i);
  return match?.[1] || fallback;
};

export const triggerBlobDownload = (blob, filename) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

export const listReportsRequest = async (params = {}) => {
  const response = await apiClient.get('/reports', { params });
  return response.data?.data;
};

export const generateRiskAssessmentReportRequest = async (assessmentId) => {
  const response = await apiClient.post(
    '/reports/risk-assessment',
    { assessmentId },
    { timeout: 30000 }
  );
  return response.data?.data?.report;
};

export const generateCreditMemoReportRequest = async ({
  applicationId,
  includePolicyEvidence = false,
  policyQuery = '',
}) => {
  const response = await apiClient.post(
    '/reports/credit-memo',
    { applicationId, includePolicyEvidence, policyQuery },
    { timeout: 45000 }
  );
  return response.data?.data?.report;
};

export const deleteReportRequest = async (id) => {
  const response = await apiClient.delete(`/reports/${id}`);
  return response.data?.data;
};

export const downloadReportFileRequest = async (report) => {
  const response = await apiClient.get(`/reports/${report.id}/download`, {
    responseType: 'blob',
    timeout: 30000,
  });
  const filename = extractFilename(
    response.headers?.['content-disposition'],
    report.filename || `${report.reportId}.pdf`
  );
  triggerBlobDownload(response.data, filename);
  return filename;
};

export const exportCsvRequest = async (kind, params = {}) => {
  const endpointMap = {
    assessments: '/reports/exports/assessments.csv',
    applications: '/reports/exports/applications.csv',
    portfolio: '/reports/exports/portfolio.csv',
  };
  const endpoint = endpointMap[kind];
  if (!endpoint) throw new Error(`Unsupported CSV export type: ${kind}`);

  const response = await apiClient.get(endpoint, {
    params,
    responseType: 'blob',
    timeout: 30000,
  });
  const filename = extractFilename(
    response.headers?.['content-disposition'],
    `finrisk_${kind}.csv`
  );
  const rowCount = Number.parseInt(response.headers?.['x-export-row-count'] || '0', 10);
  triggerBlobDownload(response.data, filename);
  return { filename, rowCount };
};

export const getReportDownloadUrl = (id) => `${API_BASE_URL}/reports/${id}/download`;
