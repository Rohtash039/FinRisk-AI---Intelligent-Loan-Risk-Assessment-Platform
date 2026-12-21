import {
  deleteConversation,
  getConversationById,
  listConversations,
  renameConversation,
  sendAssistantMessage,
} from '../services/assistantService.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const chat = asyncHandler(async (req, res) => {
  const { query, conversationId, applicationIdHint, documentIdFilter, clientRequestId } =
    req.body || {};
  const idempotencyKey =
    req.get('Idempotency-Key') || req.get('X-Idempotency-Key') || clientRequestId || null;

  // Strictly ignore any client-supplied userId, userRole, or conversationHistory
  const result = await sendAssistantMessage({
    user: req.user,
    query,
    conversationId,
    applicationIdHint,
    documentIdFilter,
    idempotencyKey,
    requestId: req.requestId,
  });

  res.status(200).json({
    success: true,
    data: result,
  });
});

export const list = asyncHandler(async (req, res) => {
  const { page, limit } = req.query;
  const result = await listConversations({ user: req.user, page, limit });

  res.status(200).json({
    success: true,
    data: result,
  });
});

export const getById = asyncHandler(async (req, res) => {
  const conversation = await getConversationById({
    id: req.params.id,
    user: req.user,
  });

  res.status(200).json({
    success: true,
    data: { conversation },
  });
});

export const rename = asyncHandler(async (req, res) => {
  const conversation = await renameConversation({
    id: req.params.id,
    user: req.user,
    title: req.body?.title,
  });

  res.status(200).json({
    success: true,
    data: { conversation },
  });
});

export const remove = asyncHandler(async (req, res) => {
  const result = await deleteConversation({
    id: req.params.id,
    user: req.user,
  });

  res.status(200).json({
    success: true,
    data: result,
  });
});
