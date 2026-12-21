import mongoose from 'mongoose';

export const REPORT_TYPES = Object.freeze({
  RISK_ASSESSMENT_PDF: 'risk_assessment_pdf',
  CREDIT_MEMO_PDF: 'credit_memo_pdf',
  ASSESSMENTS_CSV: 'assessments_csv',
  APPLICATIONS_CSV: 'applications_csv',
  PORTFOLIO_CSV: 'portfolio_csv',
});

export const REPORT_TYPE_LIST = Object.freeze(Object.values(REPORT_TYPES));

const reportSchema = new mongoose.Schema(
  {
    reportId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    reportType: {
      type: String,
      enum: REPORT_TYPE_LIST,
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    applicationRef: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'LoanApplication',
      default: null,
    },
    applicationId: {
      type: String,
      default: null,
      trim: true,
    },
    assessmentRef: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'RiskAssessment',
      default: null,
    },
    gridFsFileId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    filename: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    mimeType: {
      type: String,
      required: true,
      trim: true,
    },
    sizeBytes: {
      type: Number,
      default: 0,
      min: 0,
    },
    status: {
      type: String,
      enum: ['ready', 'failed'],
      default: 'ready',
      index: true,
    },
    errorMessage: {
      type: String,
      default: null,
      maxlength: 500,
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: () => ({}),
    },
    isDeleted: {
      type: Boolean,
      default: false,
      index: true,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
  },
  {
    collection: 'reports',
    timestamps: true,
    versionKey: false,
  }
);

reportSchema.index({ ownerId: 1, isDeleted: 1, createdAt: -1 });

reportSchema.methods.toSafeJSON = function toSafeJSON() {
  const ownerObj =
    this.ownerId && typeof this.ownerId === 'object' && 'fullName' in this.ownerId
      ? {
          id: this.ownerId._id.toString(),
          fullName: this.ownerId.fullName,
          email: this.ownerId.email,
        }
      : { id: this.ownerId?.toString() };

  return {
    id: this._id.toString(),
    reportId: this.reportId,
    reportType: this.reportType,
    title: this.title,
    owner: ownerObj,
    applicationId: this.applicationId,
    assessmentRef: this.assessmentRef ? this.assessmentRef.toString() : null,
    filename: this.filename,
    mimeType: this.mimeType,
    sizeBytes: this.sizeBytes,
    status: this.status,
    errorMessage: this.errorMessage,
    metadata: this.metadata || {},
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

export const Report = mongoose.model('Report', reportSchema);
export default Report;
