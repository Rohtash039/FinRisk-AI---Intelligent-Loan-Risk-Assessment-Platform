import mongoose from 'mongoose';

export const EMPLOYMENT_TYPES = Object.freeze([
  'salaried',
  'self_employed',
  'business_owner',
  'unemployed',
]);

export const LOAN_PURPOSES = Object.freeze([
  'personal',
  'home',
  'vehicle',
  'education',
  'business',
  'other',
]);

export const APPLICATION_STATUSES = Object.freeze({
  DRAFT: 'draft',
  PENDING_REVIEW: 'pending_review',
  COMPLETED: 'completed',
  WITHDRAWN: 'withdrawn',
});

export const APPLICATION_STATUS_LIST = Object.freeze(Object.values(APPLICATION_STATUSES));

export const ALLOWED_STATUS_TRANSITIONS = Object.freeze({
  [APPLICATION_STATUSES.DRAFT]: [
    APPLICATION_STATUSES.PENDING_REVIEW,
    APPLICATION_STATUSES.WITHDRAWN,
  ],
  [APPLICATION_STATUSES.PENDING_REVIEW]: [
    APPLICATION_STATUSES.DRAFT,
    APPLICATION_STATUSES.COMPLETED,
    APPLICATION_STATUSES.WITHDRAWN,
  ],
  [APPLICATION_STATUSES.COMPLETED]: [],
  [APPLICATION_STATUSES.WITHDRAWN]: [],
});

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_REGEX = /^[+\d][\d\s\-()]{6,20}$/;

const applicantSchema = new mongoose.Schema(
  {
    fullName: {
      type: String,
      required: [true, 'Applicant full name is required.'],
      trim: true,
      minlength: [2, 'Applicant full name must be at least 2 characters.'],
      maxlength: [120, 'Applicant full name must not exceed 120 characters.'],
    },
    email: {
      type: String,
      required: [true, 'Applicant email is required.'],
      trim: true,
      lowercase: true,
      maxlength: [254, 'Applicant email must not exceed 254 characters.'],
      validate: {
        validator: (value) => EMAIL_REGEX.test(value),
        message: 'Please provide a valid applicant email address.',
      },
    },
    phoneNumber: {
      type: String,
      required: [true, 'Applicant phone number is required.'],
      trim: true,
      validate: {
        validator: (value) => PHONE_REGEX.test(value),
        message: 'Please provide a valid phone number.',
      },
    },
  },
  { _id: false }
);

const employmentSchema = new mongoose.Schema(
  {
    employmentType: {
      type: String,
      enum: {
        values: EMPLOYMENT_TYPES,
        message: 'Invalid employment type.',
      },
      required: [true, 'Employment type is required.'],
    },
    employerName: {
      type: String,
      trim: true,
      maxlength: [140, 'Employer name must not exceed 140 characters.'],
      default: '',
    },
    employmentYears: {
      type: Number,
      required: [true, 'Employment duration in years is required.'],
      min: [0, 'Employment years cannot be negative.'],
      max: [60, 'Employment years cannot exceed 60.'],
    },
  },
  { _id: false }
);

const financialSchema = new mongoose.Schema(
  {
    annualIncome: {
      type: Number,
      required: [true, 'Annual income is required.'],
      min: [0, 'Annual income cannot be negative.'],
      max: [100000000, 'Annual income exceeds supported range.'],
    },
    monthlyIncome: {
      type: Number,
      required: [true, 'Monthly income is required.'],
      min: [0, 'Monthly income cannot be negative.'],
      max: [10000000, 'Monthly income exceeds supported range.'],
    },
    existingDebt: {
      type: Number,
      required: [true, 'Existing debt is required.'],
      min: [0, 'Existing debt cannot be negative.'],
      max: [100000000, 'Existing debt exceeds supported range.'],
    },
    monthlyDebtPayment: {
      type: Number,
      required: [true, 'Monthly debt payment is required.'],
      min: [0, 'Monthly debt payment cannot be negative.'],
      max: [10000000, 'Monthly debt payment exceeds supported range.'],
    },
  },
  { _id: false }
);

const loanSchema = new mongoose.Schema(
  {
    requestedLoanAmount: {
      type: Number,
      required: [true, 'Requested loan amount is required.'],
      min: [500, 'Requested loan amount must be at least 500.'],
      max: [50000000, 'Requested loan amount exceeds supported range.'],
    },
    loanPurpose: {
      type: String,
      enum: {
        values: LOAN_PURPOSES,
        message: 'Invalid loan purpose.',
      },
      required: [true, 'Loan purpose is required.'],
    },
    loanTermMonths: {
      type: Number,
      required: [true, 'Loan term in months is required.'],
      min: [6, 'Loan term must be at least 6 months.'],
      max: [360, 'Loan term must not exceed 360 months.'],
    },
  },
  { _id: false }
);

const creditSchema = new mongoose.Schema(
  {
    creditScore: {
      type: Number,
      required: [true, 'Credit score is required.'],
      min: [300, 'Credit score must be between 300 and 850.'],
      max: [850, 'Credit score must be between 300 and 850.'],
    },
    creditHistoryYears: {
      type: Number,
      required: [true, 'Credit history duration is required.'],
      min: [0, 'Credit history years cannot be negative.'],
      max: [80, 'Credit history years cannot exceed 80.'],
    },
    previousDefaults: {
      type: Number,
      required: [true, 'Previous defaults count is required.'],
      min: [0, 'Previous defaults cannot be negative.'],
      max: [50, 'Previous defaults exceeds supported range.'],
    },
    latePayments: {
      type: Number,
      required: [true, 'Late payments count is required.'],
      min: [0, 'Late payments cannot be negative.'],
      max: [200, 'Late payments exceeds supported range.'],
    },
  },
  { _id: false }
);

const loanApplicationSchema = new mongoose.Schema(
  {
    applicationId: {
      type: String,
      required: true,
      unique: true,
      immutable: true,
      trim: true,
    },
    applicant: {
      type: applicantSchema,
      required: true,
    },
    employment: {
      type: employmentSchema,
      required: true,
    },
    financial: {
      type: financialSchema,
      required: true,
    },
    loan: {
      type: loanSchema,
      required: true,
    },
    credit: {
      type: creditSchema,
      required: true,
    },
    status: {
      type: String,
      enum: {
        values: APPLICATION_STATUS_LIST,
        message: 'Invalid application status.',
      },
      default: APPLICATION_STATUSES.DRAFT,
      required: true,
    },
    analystNotes: {
      type: String,
      trim: true,
      maxlength: [2000, 'Analyst notes must not exceed 2000 characters.'],
      default: '',
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    isDeleted: {
      type: Boolean,
      default: false,
      required: true,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
  },
  {
    collection: 'loan_applications',
    timestamps: true,
    versionKey: false,
  }
);

// Compound indexes for ownership-scoped listing, filtering, sorting, and dashboard aggregation
loanApplicationSchema.index({ createdBy: 1, isDeleted: 1, createdAt: -1 });
loanApplicationSchema.index({ isDeleted: 1, status: 1, createdAt: -1 });
loanApplicationSchema.index({ isDeleted: 1, 'loan.loanPurpose': 1, createdAt: -1 });
loanApplicationSchema.index({ isDeleted: 1, 'applicant.fullName': 1 });

/**
 * Extracts strictly non-PII quantitative/domain features for future ML risk scoring.
 * Never includes name, email, phoneNumber, employerName, or protected characteristics.
 */
loanApplicationSchema.methods.toMLFeaturePayload = function toMLFeaturePayload() {
  const monthlyIncome = this.financial.monthlyIncome;
  const debtToIncomeRatio =
    monthlyIncome > 0
      ? Number(((this.financial.monthlyDebtPayment / monthlyIncome) * 100).toFixed(2))
      : null;

  return {
    applicationId: this.applicationId,
    employmentType: this.employment.employmentType,
    employmentYears: this.employment.employmentYears,
    annualIncome: this.financial.annualIncome,
    monthlyIncome: this.financial.monthlyIncome,
    existingDebt: this.financial.existingDebt,
    monthlyDebtPayment: this.financial.monthlyDebtPayment,
    debtToIncomeRatio,
    requestedLoanAmount: this.loan.requestedLoanAmount,
    loanPurpose: this.loan.loanPurpose,
    loanTermMonths: this.loan.loanTermMonths,
    creditScore: this.credit.creditScore,
    creditHistoryYears: this.credit.creditHistoryYears,
    previousDefaults: this.credit.previousDefaults,
    latePayments: this.credit.latePayments,
  };
};

loanApplicationSchema.methods.toSafeJSON = function toSafeJSON() {
  return {
    id: this._id.toString(),
    applicationId: this.applicationId,
    applicant: {
      fullName: this.applicant.fullName,
      email: this.applicant.email,
      phoneNumber: this.applicant.phoneNumber,
    },
    employment: {
      employmentType: this.employment.employmentType,
      employerName: this.employment.employerName || '',
      employmentYears: this.employment.employmentYears,
    },
    financial: {
      annualIncome: this.financial.annualIncome,
      monthlyIncome: this.financial.monthlyIncome,
      existingDebt: this.financial.existingDebt,
      monthlyDebtPayment: this.financial.monthlyDebtPayment,
    },
    loan: {
      requestedLoanAmount: this.loan.requestedLoanAmount,
      loanPurpose: this.loan.loanPurpose,
      loanTermMonths: this.loan.loanTermMonths,
    },
    credit: {
      creditScore: this.credit.creditScore,
      creditHistoryYears: this.credit.creditHistoryYears,
      previousDefaults: this.credit.previousDefaults,
      latePayments: this.credit.latePayments,
    },
    status: this.status,
    analystNotes: this.analystNotes || '',
    createdBy:
      this.createdBy && typeof this.createdBy === 'object' && 'fullName' in this.createdBy
        ? {
            id: this.createdBy._id.toString(),
            fullName: this.createdBy.fullName,
            email: this.createdBy.email,
          }
        : this.createdBy?.toString(),
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

export const LoanApplication = mongoose.model('LoanApplication', loanApplicationSchema);
export default LoanApplication;
