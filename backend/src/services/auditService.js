import { AuditLog } from '../models/AuditLog.js';

/**
 * Records an immutable non-PII audit event for loan application lifecycle operations.
 */
export const recordAuditEvent = async ({
  actorId,
  action,
  targetType = 'LoanApplication',
  targetId,
  targetApplicationId,
  metadata = {},
}) => {
  return AuditLog.create({
    actorId,
    action,
    targetType,
    targetId,
    targetApplicationId,
    metadata,
  });
};
