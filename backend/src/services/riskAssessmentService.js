import { AUDIT_ACTIONS } from '../models/AuditLog.js';
import { APPLICATION_STATUSES, LoanApplication } from '../models/LoanApplication.js';
import { RiskAssessment } from '../models/RiskAssessment.js';
import { USER_ROLES } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { assertValidObjectId } from '../utils/validators.js';
import { buildAccessFilter } from './applicationService.js';
import { recordAuditEvent } from './auditService.js';
import {
  requestGlobalExplainability,
  requestLocalExplanation,
  requestPrediction,
} from './mlClient.js';

// In-process concurrency guard preventing duplicate simultaneous assessments per application
const inFlightAssessments = new Set();

const buildAssessmentAccessFilter = (user) => {
  if (user.role === USER_ROLES.ADMIN) {
    return {};
  }
  return { applicationOwnerId: user._id };
};

/**
 * Strictly extracts the non-PII ML feature contract from a LoanApplication document.
 * Never includes applicant name, email, phoneNumber, employerName, or protected attributes.
 */
export const buildPredictionPayloadFromApplication = (application) => {
  const monthlyIncome = application.financial?.monthlyIncome;
  const monthlyDebtPayment = application.financial?.monthlyDebtPayment;

  if (typeof monthlyIncome !== 'number' || !Number.isFinite(monthlyIncome) || monthlyIncome <= 0) {
    throw new ApiError(
      400,
      'Monthly income must be greater than 0 to compute debt-to-income ratio for risk scoring.'
    );
  }

  const derivedDti = Number(((monthlyDebtPayment / monthlyIncome) * 100).toFixed(2));
  if (!Number.isFinite(derivedDti) || derivedDti < 0 || derivedDti > 100) {
    throw new ApiError(
      400,
      'Derived debt-to-income ratio must fall between 0% and 100% for the current ML model.'
    );
  }

  return {
    applicationId: application.applicationId,
    requestedLoanAmount: application.loan.requestedLoanAmount,
    loanTermMonths: application.loan.loanTermMonths,
    annualIncome: application.financial.annualIncome,
    debtToIncomeRatio: derivedDti,
    employmentYears: application.employment.employmentYears,
    creditScore: application.credit.creditScore,
    creditHistoryYears: application.credit.creditHistoryYears,
    latePayments: application.credit.latePayments,
    loanPurpose: application.loan.loanPurpose,
  };
};

export const createAssessmentForApplication = async ({
  applicationObjectId,
  user,
  mlOptions = {},
}) => {
  assertValidObjectId(applicationObjectId, 'application');

  const lockKey = String(applicationObjectId);
  if (inFlightAssessments.has(lockKey)) {
    throw new ApiError(
      409,
      'A risk assessment is already in progress for this loan application. Please wait and retry.'
    );
  }

  inFlightAssessments.add(lockKey);

  try {
    const application = await LoanApplication.findOne({
      _id: applicationObjectId,
      ...buildAccessFilter(user),
    });

    if (!application) {
      throw new ApiError(404, 'Loan application not found.');
    }

    if (application.status === APPLICATION_STATUSES.WITHDRAWN) {
      throw new ApiError(400, 'Withdrawn loan applications cannot be assessed.');
    }

    const featurePayload = buildPredictionPayloadFromApplication(application);

    // Call both prediction and local SHAP explainability endpoints on FastAPI
    const [predictionResult, explanationResult] = await Promise.all([
      requestPrediction(featurePayload, mlOptions),
      requestLocalExplanation(featurePayload, mlOptions),
    ]);

    if (predictionResult.modelVersion !== explanationResult.modelVersion) {
      throw new ApiError(
        502,
        'ML service returned mismatched model versions between prediction and explanation.'
      );
    }

    // Determine next immutable version number for this application
    const latest = await RiskAssessment.findOne({ applicationRef: application._id })
      .sort({ assessmentNumber: -1 })
      .select('assessmentNumber')
      .lean();
    const nextNumber = (latest?.assessmentNumber || 0) + 1;

    const { applicationId: _ignoredAppId, ...featureSnapshot } = featurePayload;

    const assessment = await RiskAssessment.create({
      applicationRef: application._id,
      applicationId: application.applicationId,
      assessmentNumber: nextNumber,
      assessedBy: user._id,
      applicationOwnerId: application.createdBy,
      modelName: predictionResult.modelName,
      modelVersion: predictionResult.modelVersion,
      defaultProbability: predictionResult.defaultProbability,
      prediction: predictionResult.prediction,
      riskLabel: predictionResult.riskLabel,
      decisionThreshold: predictionResult.classificationThreshold,
      status: 'completed',
      featureSnapshot,
      explanation: {
        method: explanationResult.explanationMethod || 'TreeSHAP',
        explanationSpace: explanationResult.explanationSpace,
        calibrationApplied: explanationResult.calibrationApplied,
        calibrationNote: explanationResult.calibrationNote,
        baseValue: explanationResult.baseValue,
        shapSum: explanationResult.shapSum,
        uncalibratedMargin: explanationResult.uncalibratedMargin,
        uncalibratedProbability: explanationResult.uncalibratedProbability,
        additivityError: explanationResult.additivityError,
        rawEncodedFeatureCount: explanationResult.rawEncodedFeatureCount,
        contributions: explanationResult.contributions,
        topRiskIncreasing: explanationResult.topRiskIncreasing,
        topRiskDecreasing: explanationResult.topRiskDecreasing,
      },
      assessedAt: new Date(predictionResult.predictedAt || Date.now()),
    });

    await recordAuditEvent({
      actorId: user._id,
      action: AUDIT_ACTIONS.ASSESSMENT_CREATED,
      targetId: assessment._id,
      targetApplicationId: application.applicationId,
      metadata: {
        assessmentNumber: assessment.assessmentNumber,
        modelName: assessment.modelName,
        modelVersion: assessment.modelVersion,
        riskLabel: assessment.riskLabel,
      },
    });

    await assessment.populate('assessedBy', 'fullName email');
    return assessment.toSafeJSON();
  } finally {
    inFlightAssessments.delete(lockKey);
  }
};

export const listAssessments = async ({ query = {}, user }) => {
  const rawPage = Number.parseInt(String(query.page ?? '1'), 10);
  const rawLimit = Number.parseInt(String(query.limit ?? '10'), 10);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
  const limit = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(rawLimit, 100) : 10;

  const filter = buildAssessmentAccessFilter(user);

  if (query.riskLabel !== undefined && query.riskLabel !== '') {
    if (query.riskLabel !== 'low_risk' && query.riskLabel !== 'high_risk') {
      throw new ApiError(400, 'Invalid riskLabel filter. Allowed: low_risk, high_risk.');
    }
    filter.riskLabel = query.riskLabel;
  }

  if (query.applicationId !== undefined && query.applicationId !== '') {
    assertValidObjectId(String(query.applicationId), 'application');
    filter.applicationRef = query.applicationId;
  }

  const skip = (page - 1) * limit;

  const [items, totalRecords] = await Promise.all([
    RiskAssessment.find(filter)
      .sort({ assessedAt: -1, assessmentNumber: -1 })
      .skip(skip)
      .limit(limit)
      .populate('assessedBy', 'fullName email'),
    RiskAssessment.countDocuments(filter),
  ]);

  const totalPages = Math.max(1, Math.ceil(totalRecords / limit));

  return {
    assessments: items.map((doc) => doc.toSafeJSON()),
    pagination: {
      totalRecords,
      currentPage: page,
      totalPages,
      limit,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
    },
  };
};

export const getAssessmentById = async ({ id, user }) => {
  assertValidObjectId(id, 'assessment');

  const assessment = await RiskAssessment.findOne({
    _id: id,
    ...buildAssessmentAccessFilter(user),
  }).populate('assessedBy', 'fullName email');

  if (!assessment) {
    throw new ApiError(404, 'Risk assessment not found.');
  }

  return assessment.toSafeJSON();
};

export const getApplicationAssessmentHistory = async ({ applicationObjectId, query = {}, user }) => {
  assertValidObjectId(applicationObjectId, 'application');

  const application = await LoanApplication.findOne({
    _id: applicationObjectId,
    ...buildAccessFilter(user),
  })
    .select('_id applicationId')
    .lean();

  if (!application) {
    throw new ApiError(404, 'Loan application not found.');
  }

  const rawPage = Number.parseInt(String(query.page ?? '1'), 10);
  const rawLimit = Number.parseInt(String(query.limit ?? '20'), 10);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
  const limit = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(rawLimit, 100) : 20;
  const skip = (page - 1) * limit;

  const filter = { applicationRef: application._id };
  const [items, totalRecords] = await Promise.all([
    RiskAssessment.find(filter)
      .sort({ assessmentNumber: -1 })
      .skip(skip)
      .limit(limit)
      .populate('assessedBy', 'fullName email'),
    RiskAssessment.countDocuments(filter),
  ]);

  const totalPages = Math.max(1, Math.ceil(totalRecords / limit));

  return {
    applicationId: application.applicationId,
    assessments: items.map((doc) => doc.toSafeJSON()),
    pagination: {
      totalRecords,
      currentPage: page,
      totalPages,
      limit,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
    },
  };
};

export const getAssessmentExplanation = async ({ id, user }) => {
  const assessment = await getAssessmentById({ id, user });
  return {
    assessmentId: assessment.id,
    applicationId: assessment.applicationId,
    assessmentNumber: assessment.assessmentNumber,
    modelName: assessment.modelName,
    modelVersion: assessment.modelVersion,
    defaultProbability: assessment.defaultProbability,
    decisionThreshold: assessment.decisionThreshold,
    riskLabel: assessment.riskLabel,
    explanation: assessment.explanation,
    assessedAt: assessment.assessedAt,
  };
};

export const getGlobalModelExplainability = async (mlOptions = {}) => {
  return requestGlobalExplainability(mlOptions);
};
