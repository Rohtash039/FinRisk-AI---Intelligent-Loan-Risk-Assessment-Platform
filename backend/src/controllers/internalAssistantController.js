import mongoose from 'mongoose';
import { USER_ROLES } from '../models/User.js';
import { getAuthorizedAssessmentContext } from '../services/assistantService.js';
import { searchKnowledgeBase } from '../services/rag/documentIngestionService.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const validateInternalUser = (body) => {
  const { userId, userRole } = body || {};
  if (!userId || !mongoose.Types.ObjectId.isValid(String(userId))) {
    throw new ApiError(400, 'Valid userId is required.');
  }
  if (userRole !== USER_ROLES.ANALYST && userRole !== USER_ROLES.ADMIN) {
    throw new ApiError(400, 'Valid userRole (analyst or admin) is required.');
  }
  return {
    _id: new mongoose.Types.ObjectId(String(userId)),
    role: userRole,
  };
};

/**
 * Internal allowlisted retrieval tool endpoint for assistant-service.
 * Reuses Gemini embeddings + real MongoDB Atlas $vectorSearch with zero local fallback.
 */
export const internalRetrieve = asyncHandler(async (req, res) => {
  const user = validateInternalUser(req.body);
  const { query, topK, documentId } = req.body || {};

  const result = await searchKnowledgeBase({
    query,
    topK,
    documentId,
    user,
  });

  res.status(200).json({
    success: true,
    data: result,
  });
});

/**
 * Internal allowlisted read-only risk assessment context endpoint for assistant-service.
 * Never creates or runs a new ML assessment.
 */
export const internalAssessmentContext = asyncHandler(async (req, res) => {
  const { userId, userRole, applicationId } = req.body || {};

  const result = await getAuthorizedAssessmentContext({
    userId: String(userId || ''),
    userRole: String(userRole || ''),
    applicationId,
  });

  res.status(200).json({
    success: true,
    data: result,
  });
});
