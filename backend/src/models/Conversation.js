import mongoose from 'mongoose';

const citationSchema = new mongoose.Schema(
  {
    chunkId: { type: String, required: true },
    documentId: { type: String, required: true },
    documentTitle: { type: String, required: true },
    sourceFilename: { type: String, required: true },
    pageStart: { type: Number, required: true, min: 1 },
    pageEnd: { type: Number, required: true, min: 1 },
    sectionTitle: { type: String, default: '' },
    score: { type: Number, default: null },
    excerpt: { type: String, default: '', maxlength: 600 },
  },
  { _id: false }
);

const riskContextSummarySchema = new mongoose.Schema(
  {
    applicationId: { type: String, required: true },
    assessmentId: { type: String, required: true },
    assessmentNumber: { type: Number, required: true },
    modelName: { type: String, required: true },
    modelVersion: { type: String, required: true },
    defaultProbability: { type: Number, required: true },
    decisionThreshold: { type: Number, required: true },
    riskLabel: { type: String, enum: ['low_risk', 'high_risk'], required: true },
    baseValue: { type: Number, required: true },
    uncalibratedMargin: { type: Number, required: true },
    uncalibratedProbability: { type: Number, required: true },
    calibrationApplied: { type: Boolean, required: true },
    assessedAt: { type: String, required: true },
  },
  { _id: false }
);

const messageSchema = new mongoose.Schema(
  {
    role: {
      type: String,
      enum: ['user', 'assistant'],
      required: true,
    },
    content: {
      type: String,
      required: true,
      maxlength: 12000,
    },
    citations: {
      type: [citationSchema],
      default: () => [],
    },
    intent: {
      type: String,
      default: null,
    },
    evidenceStatus: {
      type: String,
      enum: [
        'grounded',
        'assessment_backed',
        'general_explanation',
        'insufficient_evidence',
        'blocked',
        'unsupported',
        'error',
        null,
      ],
      default: null,
    },
    validationStatus: {
      type: String,
      default: null,
    },
    usedRetrieval: {
      type: Boolean,
      default: false,
    },
    usedRiskTools: {
      type: Boolean,
      default: false,
    },
    suggestedFollowUps: {
      type: [String],
      default: () => [],
    },
    riskContextSummary: {
      type: riskContextSummarySchema,
      default: null,
    },
    model: {
      type: String,
      default: null,
    },
    requestId: {
      type: String,
      default: null,
      trim: true,
      maxlength: 120,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: true }
);

const conversationSchema = new mongoose.Schema(
  {
    conversationId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
      default: 'New conversation',
    },
    messages: {
      type: [messageSchema],
      default: () => [],
    },
    lastMessageAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
    messageCount: {
      type: Number,
      default: 0,
      min: 0,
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
    initialRequestId: {
      type: String,
      default: null,
      trim: true,
      maxlength: 120,
    },
  },
  {
    collection: 'conversations',
    timestamps: true,
    versionKey: false,
  }
);

conversationSchema.index({ ownerId: 1, isDeleted: 1, lastMessageAt: -1 });
conversationSchema.index(
  { ownerId: 1, initialRequestId: 1 },
  {
    unique: true,
    partialFilterExpression: { initialRequestId: { $type: 'string' } },
  }
);
conversationSchema.index(
  { _id: 1, 'messages.requestId': 1 },
  {
    partialFilterExpression: { 'messages.requestId': { $type: 'string' } },
  }
);

conversationSchema.methods.toSummaryJSON = function toSummaryJSON() {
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
    conversationId: this.conversationId,
    title: this.title,
    owner: ownerObj,
    messageCount: this.messageCount,
    lastMessageAt: this.lastMessageAt,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

conversationSchema.methods.toDetailJSON = function toDetailJSON() {
  return {
    ...this.toSummaryJSON(),
    messages: (this.messages || []).map((msg) => ({
      id: msg._id?.toString(),
      role: msg.role,
      content: msg.content,
      citations: msg.citations || [],
      intent: msg.intent || null,
      evidenceStatus: msg.evidenceStatus || null,
      validationStatus: msg.validationStatus || null,
      usedRetrieval: Boolean(msg.usedRetrieval),
      usedRiskTools: Boolean(msg.usedRiskTools),
      suggestedFollowUps: msg.suggestedFollowUps || [],
      riskContextSummary: msg.riskContextSummary || null,
      model: msg.model || null,
      createdAt: msg.createdAt,
    })),
  };
};

export const Conversation = mongoose.model('Conversation', conversationSchema);
export default Conversation;
