import mongoose from 'mongoose';
import { AUDIT_ACTIONS } from '../../models/AuditLog.js';
import { LoanApplication } from '../../models/LoanApplication.js';
import { REPORT_TYPES, Report } from '../../models/Report.js';
import { RiskAssessment } from '../../models/RiskAssessment.js';
import { USER_ROLES } from '../../models/User.js';
import { ApiError } from '../../utils/ApiError.js';
import { logger } from '../../utils/logger.js';
import { generateReportId } from '../../utils/reportId.js';
import { assertValidObjectId } from '../../utils/validators.js';
import { recordAuditEvent } from '../auditService.js';
import { searchKnowledgeBase } from '../rag/documentIngestionService.js';
import { buildCsv } from './csvSanitizer.js';
import { buildCreditMemoPdf, buildRiskAssessmentPdf } from './pdfReportGenerator.js';
import {
  deleteReportFromGridFs,
  openReportDownloadStream,
  uploadReportBufferToGridFs,
} from './reportGridFs.js';

const MAX_CSV_ROWS = 1000;

const buildReportAccessFilter = (user) => {
  if (user.role === USER_ROLES.ADMIN) {
    return { isDeleted: false };
  }
  return { ownerId: user._id, isDeleted: false };
};

const buildApplicationAccessFilter = (user) => {
  if (user.role === USER_ROLES.ADMIN) {
    return { isDeleted: false };
  }
  return { createdBy: user._id, isDeleted: false };
};

const buildAssessmentAccessFilter = (user) => {
  if (user.role === USER_ROLES.ADMIN) {
    return {};
  }
  return { applicationOwnerId: user._id };
};

const safeFileSlug = (value) =>
  String(value || 'report')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 60);

const persistReportWithGridFsCleanup = async ({
  createReportFn,
  reportPayload,
  deleteReportFileFn,
  gridFsFileId,
  reportId,
}) => {
  try {
    return await createReportFn(reportPayload);
  } catch (createError) {
    try {
      await deleteReportFileFn(gridFsFileId);
    } catch (cleanupError) {
      logger.error('gridfs_orphan_cleanup_failed', {
        bucket: 'compliance_reports',
        reportId,
        gridFsFileId: gridFsFileId ? String(gridFsFileId) : null,
        cleanupErrorName: cleanupError?.name || 'Error',
        cleanupErrorMessage: cleanupError?.message || '',
      });
    }
    throw createError;
  }
};

/**
 * Generates and privately stores a Compliance Credit Risk Assessment PDF from
 * an actual persisted RiskAssessment record.
 */
export const generateRiskAssessmentReport = async ({
  assessmentId,
  user,
  uploadReportFn = uploadReportBufferToGridFs,
  deleteReportFileFn = deleteReportFromGridFs,
  createReportFn = (data) => Report.create(data),
}) => {
  assertValidObjectId(assessmentId, 'risk assessment');

  const assessment = await RiskAssessment.findOne({
    _id: assessmentId,
    ...buildAssessmentAccessFilter(user),
  }).lean();

  if (!assessment) {
    throw new ApiError(404, 'Risk assessment not found or access denied.');
  }

  const application = await LoanApplication.findOne({
    _id: assessment.applicationRef,
    isDeleted: false,
  }).lean();

  if (!application) {
    throw new ApiError(404, 'Associated loan application was not found.');
  }

  const reportId = await generateReportId();
  const generatedAt = new Date();
  const filename = `${reportId}_${safeFileSlug(application.applicationId)}_assessment_v${assessment.assessmentNumber}.pdf`;

  const pdfBuffer = await buildRiskAssessmentPdf({
    reportId,
    application,
    assessment,
    generatedAt,
    includeApplicantDetails: true,
  });

  const gridFsFileId = await uploadReportFn({
    buffer: pdfBuffer,
    reportId,
    ownerId: user._id,
    filename,
    mimeType: 'application/pdf',
  });

  const reportDoc = await persistReportWithGridFsCleanup({
    createReportFn,
    deleteReportFileFn,
    gridFsFileId,
    reportId,
    reportPayload: {
      reportId,
      reportType: REPORT_TYPES.RISK_ASSESSMENT_PDF,
      title: `Risk Assessment Report — ${application.applicationId} (#${assessment.assessmentNumber})`,
      ownerId: user._id,
      applicationRef: application._id,
      applicationId: application.applicationId,
      assessmentRef: assessment._id,
      gridFsFileId,
      filename,
      mimeType: 'application/pdf',
      sizeBytes: pdfBuffer.length,
      status: 'ready',
      metadata: {
        modelName: assessment.modelName,
        modelVersion: assessment.modelVersion,
        assessmentNumber: assessment.assessmentNumber,
        defaultProbability: assessment.defaultProbability,
        riskLabel: assessment.riskLabel,
      },
    },
  });

  await recordAuditEvent({
    actorId: user._id,
    action: AUDIT_ACTIONS.REPORT_GENERATED,
    targetType: 'Report',
    targetId: reportDoc._id,
    targetApplicationId: reportId,
    metadata: {
      reportType: REPORT_TYPES.RISK_ASSESSMENT_PDF,
      applicationId: application.applicationId,
      modelVersion: assessment.modelVersion,
      sizeBytes: pdfBuffer.length,
    },
  }).catch(() => {});

  return reportDoc.toSafeJSON();
};

/**
 * Generates and privately stores a structured Financial Credit Memo PDF combining
 * persisted application data, latest persisted RiskAssessment + TreeSHAP, analyst notes,
 * and optional real MongoDB Atlas Vector Search policy citations.
 */
export const generateCreditMemoReport = async ({
  applicationId,
  includePolicyEvidence = false,
  policyQuery = '',
  user,
  knowledgeSearchFn = searchKnowledgeBase,
  uploadReportFn = uploadReportBufferToGridFs,
  deleteReportFileFn = deleteReportFromGridFs,
  createReportFn = (data) => Report.create(data),
}) => {
  assertValidObjectId(applicationId, 'loan application');

  const application = await LoanApplication.findOne({
    _id: applicationId,
    ...buildApplicationAccessFilter(user),
  }).lean();

  if (!application) {
    throw new ApiError(404, 'Loan application not found or access denied.');
  }

  const assessment = await RiskAssessment.findOne({
    applicationRef: application._id,
  })
    .sort({ assessmentNumber: -1, assessedAt: -1 })
    .lean();

  let policyChunks = [];
  let policyRetrievalNote = '';

  if (includePolicyEvidence) {
    const query =
      String(policyQuery || '').trim() ||
      `${application.loan?.loanPurpose || 'loan'} underwriting policy debt-to-income credit score requirements`;

    try {
      const searchResult = await knowledgeSearchFn({
        query: query.slice(0, 500),
        topK: 4,
        user,
      });
      policyChunks = searchResult?.results || [];
      if (policyChunks.length === 0) {
        policyRetrievalNote = 'Atlas Vector Search returned no matching authorized policy passages.';
      }
    } catch (error) {
      // Never fabricate citations; explicitly document why policy evidence is unavailable
      policyRetrievalNote = `Policy evidence could not be retrieved (${error?.message || 'search unavailable'}).`;
    }
  }

  const reportId = await generateReportId();
  const generatedAt = new Date();
  const filename = `${reportId}_${safeFileSlug(application.applicationId)}_credit_memo.pdf`;

  const pdfBuffer = await buildCreditMemoPdf({
    reportId,
    application,
    assessment,
    policyChunks,
    policyRetrievalNote,
    generatedAt,
  });

  const gridFsFileId = await uploadReportFn({
    buffer: pdfBuffer,
    reportId,
    ownerId: user._id,
    filename,
    mimeType: 'application/pdf',
  });

  const reportDoc = await persistReportWithGridFsCleanup({
    createReportFn,
    deleteReportFileFn,
    gridFsFileId,
    reportId,
    reportPayload: {
      reportId,
      reportType: REPORT_TYPES.CREDIT_MEMO_PDF,
      title: `Credit Memo — ${application.applicationId}`,
      ownerId: user._id,
      applicationRef: application._id,
      applicationId: application.applicationId,
      assessmentRef: assessment?._id || null,
      gridFsFileId,
      filename,
      mimeType: 'application/pdf',
      sizeBytes: pdfBuffer.length,
      status: 'ready',
      metadata: {
        hasAssessment: Boolean(assessment),
        modelVersion: assessment?.modelVersion || null,
        riskLabel: assessment?.riskLabel || null,
        citationCount: policyChunks.length,
        policyEvidenceRequested: Boolean(includePolicyEvidence),
      },
    },
  });

  await recordAuditEvent({
    actorId: user._id,
    action: AUDIT_ACTIONS.REPORT_GENERATED,
    targetType: 'Report',
    targetId: reportDoc._id,
    targetApplicationId: reportId,
    metadata: {
      reportType: REPORT_TYPES.CREDIT_MEMO_PDF,
      applicationId: application.applicationId,
      hasAssessment: Boolean(assessment),
      citationCount: policyChunks.length,
      sizeBytes: pdfBuffer.length,
    },
  }).catch(() => {});

  return reportDoc.toSafeJSON();
};

export const listReports = async ({ user, page = 1, limit = 20, reportType = '' }) => {
  const parsedPage = Math.max(1, Number.parseInt(String(page), 10) || 1);
  const parsedLimit = Math.min(50, Math.max(1, Number.parseInt(String(limit), 10) || 20));
  const skip = (parsedPage - 1) * parsedLimit;

  const filter = buildReportAccessFilter(user);
  if (reportType && Object.values(REPORT_TYPES).includes(reportType)) {
    filter.reportType = reportType;
  }

  const [items, totalRecords] = await Promise.all([
    Report.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parsedLimit)
      .populate('ownerId', 'fullName email'),
    Report.countDocuments(filter),
  ]);

  const totalPages = Math.max(1, Math.ceil(totalRecords / parsedLimit));

  return {
    reports: items.map((doc) => doc.toSafeJSON()),
    pagination: {
      totalRecords,
      currentPage: parsedPage,
      totalPages,
      limit: parsedLimit,
      hasNextPage: parsedPage < totalPages,
      hasPrevPage: parsedPage > 1,
    },
  };
};

export const getReportById = async ({ id, user }) => {
  assertValidObjectId(id, 'report');
  const report = await Report.findOne({
    _id: id,
    ...buildReportAccessFilter(user),
  }).populate('ownerId', 'fullName email');

  if (!report) {
    throw new ApiError(404, 'Report not found.');
  }
  return report.toSafeJSON();
};

export const getReportDownloadInfo = async ({ id, user }) => {
  assertValidObjectId(id, 'report');
  const report = await Report.findOne({
    _id: id,
    ...buildReportAccessFilter(user),
  });

  if (!report || !report.gridFsFileId) {
    throw new ApiError(404, 'Report file not found.');
  }

  await recordAuditEvent({
    actorId: user._id,
    action: AUDIT_ACTIONS.REPORT_DOWNLOADED,
    targetType: 'Report',
    targetId: report._id,
    targetApplicationId: report.reportId,
    metadata: { reportType: report.reportType },
  }).catch(() => {});

  return {
    filename: report.filename,
    mimeType: report.mimeType,
    stream: openReportDownloadStream(report.gridFsFileId),
  };
};

export const deleteReport = async ({ id, user }) => {
  assertValidObjectId(id, 'report');
  const report = await Report.findOne({
    _id: id,
    ...buildReportAccessFilter(user),
  });

  if (!report) {
    throw new ApiError(404, 'Report not found.');
  }

  report.isDeleted = true;
  report.deletedAt = new Date();
  await report.save();

  if (report.gridFsFileId) {
    await deleteReportFromGridFs(report.gridFsFileId);
    report.gridFsFileId = null;
    await report.save();
  }

  await recordAuditEvent({
    actorId: user._id,
    action: AUDIT_ACTIONS.REPORT_DELETED,
    targetType: 'Report',
    targetId: report._id,
    targetApplicationId: report.reportId,
    metadata: { reportType: report.reportType },
  }).catch(() => {});

  return { id: report._id.toString(), reportId: report.reportId, deleted: true };
};

/**
 * Exports persisted RiskAssessment history as formula-safe CSV without applicant PII.
 */
export const exportAssessmentsCsv = async ({ user, riskLabel = '', limit = 500 }) => {
  const safeLimit = Math.min(MAX_CSV_ROWS, Math.max(1, Number.parseInt(String(limit), 10) || 500));
  const filter = buildAssessmentAccessFilter(user);

  if (riskLabel === 'low_risk' || riskLabel === 'high_risk') {
    filter.riskLabel = riskLabel;
  }

  const rows = await RiskAssessment.find(filter)
    .sort({ assessedAt: -1 })
    .limit(safeLimit)
    .lean();

  const csv = buildCsv(
    [
      { label: 'Application ID', key: 'applicationId' },
      { label: 'Assessment #', key: 'assessmentNumber' },
      { label: 'Model', key: 'modelName' },
      { label: 'Model Version', key: 'modelVersion' },
      { label: 'Default Probability', key: 'defaultProbability' },
      { label: 'Threshold', key: 'decisionThreshold' },
      { label: 'Risk Label', key: 'riskLabel' },
      { label: 'Loan Amount', value: (r) => r.featureSnapshot?.requestedLoanAmount ?? '' },
      { label: 'Loan Purpose', value: (r) => r.featureSnapshot?.loanPurpose ?? '' },
      { label: 'Credit Score', value: (r) => r.featureSnapshot?.creditScore ?? '' },
      { label: 'DTI Ratio', value: (r) => r.featureSnapshot?.debtToIncomeRatio ?? '' },
      { label: 'SHAP Base Log-Odds', value: (r) => r.explanation?.baseValue ?? '' },
      { label: 'Assessed At', key: 'assessedAt' },
    ],
    rows
  );

  await recordAuditEvent({
    actorId: user._id,
    action: AUDIT_ACTIONS.REPORT_EXPORTED_CSV,
    targetType: 'Report',
    targetId: new mongoose.Types.ObjectId('000000000000000000000000'),
    targetApplicationId: REPORT_TYPES.ASSESSMENTS_CSV,
    metadata: { rowCount: rows.length, riskLabel: riskLabel || 'all' },
  }).catch(() => {});

  return {
    filename: `finrisk_risk_assessments_${new Date().toISOString().slice(0, 10)}.csv`,
    csv,
    rowCount: rows.length,
  };
};

/**
 * Exports sanitized LoanApplication summary rows (no email/phone/employer PII).
 */
export const exportApplicationsCsv = async ({ user, status = '', loanPurpose = '', limit = 500 }) => {
  const safeLimit = Math.min(MAX_CSV_ROWS, Math.max(1, Number.parseInt(String(limit), 10) || 500));
  const filter = buildApplicationAccessFilter(user);

  const allowedStatuses = ['draft', 'pending_review', 'completed', 'withdrawn'];
  if (status && allowedStatuses.includes(status)) {
    filter.status = status;
  }
  const allowedPurposes = ['personal', 'home', 'vehicle', 'education', 'business', 'other'];
  if (loanPurpose && allowedPurposes.includes(loanPurpose)) {
    filter['loan.loanPurpose'] = loanPurpose;
  }

  const rows = await LoanApplication.find(filter)
    .select('applicationId status employment.employmentType financial.annualIncome financial.existingDebt loan.requestedLoanAmount loan.loanPurpose loan.loanTermMonths credit.creditScore createdAt updatedAt')
    .sort({ createdAt: -1 })
    .limit(safeLimit)
    .lean();

  const csv = buildCsv(
    [
      { label: 'Application ID', key: 'applicationId' },
      { label: 'Status', key: 'status' },
      { label: 'Employment Type', value: (r) => r.employment?.employmentType ?? '' },
      { label: 'Annual Income', value: (r) => r.financial?.annualIncome ?? '' },
      { label: 'Existing Debt', value: (r) => r.financial?.existingDebt ?? '' },
      { label: 'Requested Amount', value: (r) => r.loan?.requestedLoanAmount ?? '' },
      { label: 'Loan Purpose', value: (r) => r.loan?.loanPurpose ?? '' },
      { label: 'Loan Term Months', value: (r) => r.loan?.loanTermMonths ?? '' },
      { label: 'Credit Score', value: (r) => r.credit?.creditScore ?? '' },
      { label: 'Created At', key: 'createdAt' },
    ],
    rows
  );

  await recordAuditEvent({
    actorId: user._id,
    action: AUDIT_ACTIONS.REPORT_EXPORTED_CSV,
    targetType: 'Report',
    targetId: new mongoose.Types.ObjectId('000000000000000000000000'),
    targetApplicationId: REPORT_TYPES.APPLICATIONS_CSV,
    metadata: { rowCount: rows.length, status: status || 'all' },
  }).catch(() => {});

  return {
    filename: `finrisk_loan_applications_${new Date().toISOString().slice(0, 10)}.csv`,
    csv,
    rowCount: rows.length,
  };
};

/**
 * Exports aggregated portfolio risk & status summary CSV using real MongoDB aggregations.
 */
export const exportPortfolioCsv = async ({ user }) => {
  const appMatch = buildApplicationAccessFilter(user);
  const assessMatch = buildAssessmentAccessFilter(user);

  const [statusAgg, purposeAgg, latestRiskAgg] = await Promise.all([
    LoanApplication.aggregate([
      { $match: appMatch },
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 },
          totalRequestedAmount: { $sum: '$loan.requestedLoanAmount' },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    LoanApplication.aggregate([
      { $match: appMatch },
      {
        $group: {
          _id: '$loan.loanPurpose',
          count: { $sum: 1 },
          totalRequestedAmount: { $sum: '$loan.requestedLoanAmount' },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    RiskAssessment.aggregate([
      { $match: assessMatch },
      { $sort: { assessmentNumber: -1, assessedAt: -1 } },
      {
        $group: {
          _id: '$applicationRef',
          riskLabel: { $first: '$riskLabel' },
          defaultProbability: { $first: '$defaultProbability' },
        },
      },
      {
        $group: {
          _id: '$riskLabel',
          count: { $sum: 1 },
          avgDefaultProbability: { $avg: '$defaultProbability' },
        },
      },
      { $sort: { _id: 1 } },
    ]),
  ]);

  const rows = [
    ...statusAgg.map((r) => ({
      dimension: 'application_status',
      category: r._id,
      count: r.count,
      totalRequestedAmount: r.totalRequestedAmount ?? 0,
      avgDefaultProbability: '',
    })),
    ...purposeAgg.map((r) => ({
      dimension: 'loan_purpose',
      category: r._id,
      count: r.count,
      totalRequestedAmount: r.totalRequestedAmount ?? 0,
      avgDefaultProbability: '',
    })),
    ...latestRiskAgg.map((r) => ({
      dimension: 'latest_risk_classification',
      category: r._id,
      count: r.count,
      totalRequestedAmount: '',
      avgDefaultProbability: Number(r.avgDefaultProbability ?? 0).toFixed(6),
    })),
  ];

  const csv = buildCsv(
    [
      { label: 'Dimension', key: 'dimension' },
      { label: 'Category', key: 'category' },
      { label: 'Count', key: 'count' },
      { label: 'Total Requested Amount', key: 'totalRequestedAmount' },
      { label: 'Avg Default Probability', key: 'avgDefaultProbability' },
    ],
    rows
  );

  await recordAuditEvent({
    actorId: user._id,
    action: AUDIT_ACTIONS.REPORT_EXPORTED_CSV,
    targetType: 'Report',
    targetId: new mongoose.Types.ObjectId('000000000000000000000000'),
    targetApplicationId: REPORT_TYPES.PORTFOLIO_CSV,
    metadata: { rowCount: rows.length },
  }).catch(() => {});

  return {
    filename: `finrisk_portfolio_summary_${new Date().toISOString().slice(0, 10)}.csv`,
    csv,
    rowCount: rows.length,
  };
};
