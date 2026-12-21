import mongoose from 'mongoose';

const shapContributionSchema = new mongoose.Schema(
  {
    featureName: { type: String, required: true },
    displayName: { type: String, required: true },
    featureValue: { type: mongoose.Schema.Types.Mixed, default: null },
    shapValue: { type: Number, required: true },
    absShapValue: { type: Number, required: true, min: 0 },
    direction: {
      type: String,
      enum: ['increases_risk', 'decreases_risk'],
      required: true,
    },
  },
  { _id: false }
);

const featureSnapshotSchema = new mongoose.Schema(
  {
    requestedLoanAmount: { type: Number, required: true },
    loanTermMonths: { type: Number, required: true },
    annualIncome: { type: Number, required: true },
    debtToIncomeRatio: { type: Number, required: true },
    employmentYears: { type: Number, required: true },
    creditScore: { type: Number, required: true },
    creditHistoryYears: { type: Number, required: true },
    latePayments: { type: Number, required: true },
    loanPurpose: { type: String, required: true },
  },
  { _id: false }
);

const explanationSchema = new mongoose.Schema(
  {
    method: { type: String, default: 'TreeSHAP', required: true },
    explanationSpace: { type: String, required: true },
    calibrationApplied: { type: Boolean, required: true },
    calibrationNote: { type: String, required: true },
    baseValue: { type: Number, required: true },
    shapSum: { type: Number, required: true },
    uncalibratedMargin: { type: Number, required: true },
    uncalibratedProbability: { type: Number, required: true, min: 0, max: 1 },
    additivityError: { type: Number, required: true, min: 0 },
    rawEncodedFeatureCount: { type: Number, required: true },
    contributions: { type: [shapContributionSchema], default: () => [] },
    topRiskIncreasing: { type: [shapContributionSchema], default: () => [] },
    topRiskDecreasing: { type: [shapContributionSchema], default: () => [] },
  },
  { _id: false }
);

const riskAssessmentSchema = new mongoose.Schema(
  {
    applicationRef: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'LoanApplication',
      required: true,
      immutable: true,
    },
    applicationId: {
      type: String,
      required: true,
      immutable: true,
      trim: true,
    },
    assessmentNumber: {
      type: Number,
      required: true,
      min: 1,
      immutable: true,
    },
    assessedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    applicationOwnerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    modelName: {
      type: String,
      required: true,
      immutable: true,
    },
    modelVersion: {
      type: String,
      required: true,
      immutable: true,
    },
    defaultProbability: {
      type: Number,
      required: true,
      min: 0,
      max: 1,
      immutable: true,
    },
    prediction: {
      type: Number,
      enum: [0, 1],
      required: true,
      immutable: true,
    },
    riskLabel: {
      type: String,
      enum: ['low_risk', 'high_risk'],
      required: true,
      immutable: true,
    },
    decisionThreshold: {
      type: Number,
      required: true,
      min: 0,
      max: 1,
      immutable: true,
    },
    status: {
      type: String,
      enum: ['completed'],
      default: 'completed',
      required: true,
      immutable: true,
    },
    featureSnapshot: {
      type: featureSnapshotSchema,
      required: true,
      immutable: true,
    },
    explanation: {
      type: explanationSchema,
      required: true,
      immutable: true,
    },
    assessedAt: {
      type: Date,
      required: true,
      default: () => new Date(),
      immutable: true,
    },
  },
  {
    collection: 'risk_assessments',
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
  }
);

// Prevent duplicate version numbers per application under concurrent writes
riskAssessmentSchema.index({ applicationRef: 1, assessmentNumber: 1 }, { unique: true });
riskAssessmentSchema.index({ applicationOwnerId: 1, assessedAt: -1 });
riskAssessmentSchema.index({ applicationRef: 1, assessedAt: -1 });
riskAssessmentSchema.index({ riskLabel: 1, assessedAt: -1 });

riskAssessmentSchema.methods.toSafeJSON = function toSafeJSON() {
  const populatedUser = (val) =>
    val && typeof val === 'object' && 'fullName' in val
      ? { id: val._id.toString(), fullName: val.fullName, email: val.email }
      : val?.toString();

  return {
    id: this._id.toString(),
    applicationRef:
      this.applicationRef && typeof this.applicationRef === 'object' && 'applicationId' in this.applicationRef
        ? this.applicationRef._id.toString()
        : this.applicationRef?.toString(),
    applicationId: this.applicationId,
    assessmentNumber: this.assessmentNumber,
    assessedBy: populatedUser(this.assessedBy),
    modelName: this.modelName,
    modelVersion: this.modelVersion,
    defaultProbability: this.defaultProbability,
    prediction: this.prediction,
    riskLabel: this.riskLabel,
    decisionThreshold: this.decisionThreshold,
    status: this.status,
    featureSnapshot: this.featureSnapshot,
    explanation: this.explanation,
    assessedAt: this.assessedAt,
    createdAt: this.createdAt,
  };
};

export const RiskAssessment = mongoose.model('RiskAssessment', riskAssessmentSchema);
export default RiskAssessment;
