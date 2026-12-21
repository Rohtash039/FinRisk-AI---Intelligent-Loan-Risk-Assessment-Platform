import {
  deleteReport,
  exportApplicationsCsv,
  exportAssessmentsCsv,
  exportPortfolioCsv,
  generateCreditMemoReport,
  generateRiskAssessmentReport,
  getReportById,
  getReportDownloadInfo,
  listReports,
} from '../services/reports/reportService.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const createAssessmentReport = asyncHandler(async (req, res) => {
  const report = await generateRiskAssessmentReport({
    assessmentId: req.body?.assessmentId,
    user: req.user,
  });

  res.status(201).json({
    success: true,
    data: { report },
  });
});

export const createCreditMemo = asyncHandler(async (req, res) => {
  const report = await generateCreditMemoReport({
    applicationId: req.body?.applicationId,
    includePolicyEvidence: Boolean(req.body?.includePolicyEvidence),
    policyQuery: req.body?.policyQuery || '',
    user: req.user,
  });

  res.status(201).json({
    success: true,
    data: { report },
  });
});

export const list = asyncHandler(async (req, res) => {
  const result = await listReports({
    user: req.user,
    page: req.query.page,
    limit: req.query.limit,
    reportType: req.query.reportType,
  });

  res.status(200).json({
    success: true,
    data: result,
  });
});

export const getById = asyncHandler(async (req, res) => {
  const report = await getReportById({
    id: req.params.id,
    user: req.user,
  });

  res.status(200).json({
    success: true,
    data: { report },
  });
});

export const download = asyncHandler(async (req, res) => {
  const { filename, mimeType, stream } = await getReportDownloadInfo({
    id: req.params.id,
    user: req.user,
  });

  res.setHeader('Content-Type', mimeType || 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  stream.on('error', () => {
    if (!res.headersSent) {
      res.status(404).json({
        success: false,
        error: { message: 'Stored report file could not be read.', statusCode: 404 },
      });
    } else {
      res.end();
    }
  });
  stream.pipe(res);
});

export const remove = asyncHandler(async (req, res) => {
  const result = await deleteReport({
    id: req.params.id,
    user: req.user,
  });

  res.status(200).json({
    success: true,
    data: result,
  });
});

export const exportAssessments = asyncHandler(async (req, res) => {
  const { filename, csv, rowCount } = await exportAssessmentsCsv({
    user: req.user,
    riskLabel: req.query.riskLabel,
    limit: req.query.limit,
  });

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Export-Row-Count', String(rowCount));
  res.status(200).send(csv);
});

export const exportApplications = asyncHandler(async (req, res) => {
  const { filename, csv, rowCount } = await exportApplicationsCsv({
    user: req.user,
    status: req.query.status,
    loanPurpose: req.query.loanPurpose,
    limit: req.query.limit,
  });

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Export-Row-Count', String(rowCount));
  res.status(200).send(csv);
});

export const exportPortfolio = asyncHandler(async (req, res) => {
  const { filename, csv, rowCount } = await exportPortfolioCsv({
    user: req.user,
  });

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Export-Row-Count', String(rowCount));
  res.status(200).send(csv);
});
