/**
 * FinRisk AI — Mongoose Model Registry
 *
 * Active models:
 * - User              (authentication & RBAC)
 * - Counter           (atomic sequence generator for FR- / KD- IDs)
 * - LoanApplication   (borrower intake CRUD & status workflow)
 * - AuditLog          (immutable event trail)
 * - RiskAssessment    (immutable ML scoring history & SHAP explanations)
 * - KnowledgeDocument (uploaded financial PDF metadata & lifecycle)
 * - DocumentChunk     (page-aware chunks + Gemini embeddings for Atlas Vector Search)
 * - Conversation      (user-isolated AI financial assistant conversation history)
 * - Report            (compliance PDF report metadata & private GridFS references)
 */

export { User, USER_ROLES } from './User.js';
export { Counter } from './Counter.js';
export { AuditLog, AUDIT_ACTIONS } from './AuditLog.js';
export { RiskAssessment } from './RiskAssessment.js';
export {
  KnowledgeDocument,
  DOCUMENT_CATEGORIES,
  DOCUMENT_STATUSES,
  DOCUMENT_STATUS_LIST,
} from './KnowledgeDocument.js';
export { DocumentChunk } from './DocumentChunk.js';
export { Conversation } from './Conversation.js';
export { Report, REPORT_TYPES, REPORT_TYPE_LIST } from './Report.js';
export {
  LoanApplication,
  EMPLOYMENT_TYPES,
  LOAN_PURPOSES,
  APPLICATION_STATUSES,
  APPLICATION_STATUS_LIST,
  ALLOWED_STATUS_TRANSITIONS,
} from './LoanApplication.js';
