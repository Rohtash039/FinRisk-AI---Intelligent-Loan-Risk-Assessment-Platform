import mongoose from 'mongoose';

export const DOCUMENT_CATEGORIES = Object.freeze([
  'loan_policy',
  'institution_guideline',
  'rbi_circular',
  'credit_risk_policy',
  'financial_report',
  'other',
]);

export const DOCUMENT_STATUSES = Object.freeze({
  UPLOADED: 'uploaded',
  PROCESSING: 'processing',
  READY: 'ready',
  FAILED: 'failed',
  DELETING: 'deleting',
});

export const DOCUMENT_STATUS_LIST = Object.freeze(Object.values(DOCUMENT_STATUSES));

const knowledgeDocumentSchema = new mongoose.Schema(
  {
    documentId: {
      type: String,
      required: true,
      unique: true,
      immutable: true,
      trim: true,
    },
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 200,
    },
    originalFilename: {
      type: String,
      required: true,
      trim: true,
      maxlength: 255,
    },
    category: {
      type: String,
      enum: DOCUMENT_CATEGORIES,
      default: 'loan_policy',
      required: true,
    },
    mimeType: {
      type: String,
      required: true,
      enum: ['application/pdf'],
    },
    fileSizeBytes: {
      type: Number,
      required: true,
      min: 1,
    },
    sha256Hash: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    gridFsFileId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
    pageCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    extractedCharCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    chunkCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    activeChunkGeneration: {
      type: Number,
      default: null,
      min: 1,
    },
    stagingChunkGeneration: {
      type: Number,
      default: null,
      min: 1,
    },
    lastChunkGeneration: {
      type: Number,
      default: 0,
      min: 0,
    },
    status: {
      type: String,
      enum: DOCUMENT_STATUS_LIST,
      default: DOCUMENT_STATUSES.UPLOADED,
      required: true,
      index: true,
    },
    failureReason: {
      type: String,
      default: '',
      maxlength: 1000,
    },
    isScannedPdf: {
      type: Boolean,
      default: false,
    },
    ocrUsed: {
      type: Boolean,
      default: false,
    },
    ocrEngine: {
      type: String,
      default: null,
    },
    embeddingModel: {
      type: String,
      default: '',
    },
    embeddingDimension: {
      type: Number,
      default: 0,
    },
    chunkConfig: {
      chunkSize: { type: Number, required: true },
      chunkOverlap: { type: Number, required: true },
    },
    processedAt: {
      type: Date,
      default: null,
    },
    processingStartedAt: {
      type: Date,
      default: null,
    },
    processingLeaseUntil: {
      type: Date,
      default: null,
    },
    processingWorkerId: {
      type: String,
      default: null,
      trim: true,
      maxlength: 120,
    },
  },
  {
    collection: 'knowledge_documents',
    timestamps: true,
    versionKey: false,
  }
);

knowledgeDocumentSchema.index({ ownerId: 1, sha256Hash: 1 });
knowledgeDocumentSchema.index({ ownerId: 1, createdAt: -1 });
knowledgeDocumentSchema.index({ status: 1, createdAt: -1 });
knowledgeDocumentSchema.index({ status: 1, processingLeaseUntil: 1 });

knowledgeDocumentSchema.methods.toSafeJSON = function toSafeJSON() {
  const populatedOwner =
    this.ownerId && typeof this.ownerId === 'object' && 'fullName' in this.ownerId
      ? {
          id: this.ownerId._id.toString(),
          fullName: this.ownerId.fullName,
          email: this.ownerId.email,
        }
      : this.ownerId?.toString();

  return {
    id: this._id.toString(),
    documentId: this.documentId,
    owner: populatedOwner,
    title: this.title,
    originalFilename: this.originalFilename,
    category: this.category,
    mimeType: this.mimeType,
    fileSizeBytes: this.fileSizeBytes,
    sha256Hash: this.sha256Hash,
    pageCount: this.pageCount,
    extractedCharCount: this.extractedCharCount,
    chunkCount: this.chunkCount,
    activeChunkGeneration: this.activeChunkGeneration ?? null,
    status: this.status,
    failureReason: this.failureReason || '',
    isScannedPdf: Boolean(this.isScannedPdf),
    ocrUsed: Boolean(this.ocrUsed),
    ocrEngine: this.ocrEngine || null,
    embeddingModel: this.embeddingModel || null,
    embeddingDimension: this.embeddingDimension || null,
    chunkConfig: this.chunkConfig,
    processingStartedAt: this.processingStartedAt || null,
    processedAt: this.processedAt,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

export const KnowledgeDocument = mongoose.model('KnowledgeDocument', knowledgeDocumentSchema);
export default KnowledgeDocument;
