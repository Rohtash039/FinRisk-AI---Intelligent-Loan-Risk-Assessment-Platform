import mongoose from 'mongoose';

export const AUDIT_ACTIONS = Object.freeze({
  APPLICATION_CREATED: 'application.created',
  APPLICATION_UPDATED: 'application.updated',
  APPLICATION_DELETED: 'application.deleted',
  APPLICATION_STATUS_CHANGED: 'application.status_changed',
  ASSESSMENT_CREATED: 'assessment.created',
  DOCUMENT_UPLOADED: 'document.uploaded',
  DOCUMENT_PROCESSED: 'document.processed',
  DOCUMENT_FAILED: 'document.failed',
  DOCUMENT_DELETED: 'document.deleted',
  KNOWLEDGE_SEARCHED: 'knowledge.searched',
  ASSISTANT_CHATTED: 'assistant.chatted',
  REPORT_GENERATED: 'report.generated',
  REPORT_DOWNLOADED: 'report.downloaded',
  REPORT_EXPORTED_CSV: 'report.exported_csv',
  REPORT_DELETED: 'report.deleted',
});

const auditLogSchema = new mongoose.Schema(
  {
    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    action: {
      type: String,
      enum: Object.values(AUDIT_ACTIONS),
      required: true,
      index: true,
    },
    targetType: {
      type: String,
      enum: ['LoanApplication', 'RiskAssessment', 'KnowledgeDocument', 'Conversation', 'Report'],
      default: 'LoanApplication',
      required: true,
    },
    targetId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    targetApplicationId: {
      type: String,
      required: true,
      trim: true,
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: () => ({}),
    },
  },
  {
    collection: 'audit_logs',
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
  }
);

auditLogSchema.index({ targetId: 1, createdAt: -1 });
auditLogSchema.index({ actorId: 1, createdAt: -1 });

export const AuditLog = mongoose.model('AuditLog', auditLogSchema);
export default AuditLog;
