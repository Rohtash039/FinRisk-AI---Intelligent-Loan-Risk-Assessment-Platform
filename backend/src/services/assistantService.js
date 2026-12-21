import mongoose from 'mongoose';
import { env, isInternalAuthConfigured } from '../config/env.js';
import { AUDIT_ACTIONS } from '../models/AuditLog.js';
import { Conversation } from '../models/Conversation.js';
import { RiskAssessment } from '../models/RiskAssessment.js';
import { USER_ROLES } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { generateConversationId } from '../utils/conversationId.js';
import { assertValidObjectId } from '../utils/validators.js';
import { recordAuditEvent } from './auditService.js';

const MAX_QUERY_LENGTH = 4000;
const MAX_TITLE_LENGTH = 120;
const MAX_IDEMPOTENCY_KEY_LENGTH = 120;
const APPLICATION_ID_PATTERN = /^FR-\d{4}-\d{6}$/i;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]+$/;

const normalizeIdempotencyKey = (rawKey) => {
  if (rawKey === undefined || rawKey === null || rawKey === '') {
    return null;
  }
  const clean = String(rawKey).trim();
  if (!clean) {
    return null;
  }
  if (clean.length > MAX_IDEMPOTENCY_KEY_LENGTH || !IDEMPOTENCY_KEY_PATTERN.test(clean)) {
    throw new ApiError(
      400,
      `Invalid idempotency key. Use up to ${MAX_IDEMPOTENCY_KEY_LENGTH} alphanumeric, '.', '_', ':', or '-' characters.`
    );
  }
  return clean;
};

const formatTurnResponse = ({ conversation, savedUserMsg, savedAssistantMsg }) => ({
  conversation: conversation.toSummaryJSON(),
  userMessage: {
    id: savedUserMsg._id.toString(),
    role: savedUserMsg.role,
    content: savedUserMsg.content,
    createdAt: savedUserMsg.createdAt,
  },
  assistantMessage: {
    id: savedAssistantMsg._id.toString(),
    role: savedAssistantMsg.role,
    content: savedAssistantMsg.content,
    citations: savedAssistantMsg.citations || [],
    intent: savedAssistantMsg.intent,
    evidenceStatus: savedAssistantMsg.evidenceStatus,
    validationStatus: savedAssistantMsg.validationStatus,
    usedRetrieval: savedAssistantMsg.usedRetrieval,
    usedRiskTools: savedAssistantMsg.usedRiskTools,
    suggestedFollowUps: savedAssistantMsg.suggestedFollowUps || [],
    riskContextSummary: savedAssistantMsg.riskContextSummary || null,
    model: savedAssistantMsg.model,
    createdAt: savedAssistantMsg.createdAt,
  },
});

const findTurnByRequestId = (conversation, idempotencyKey) => {
  if (!idempotencyKey || !conversation?.messages?.length) {
    return null;
  }
  const savedUserMsg = conversation.messages.find(
    (msg) => msg.role === 'user' && msg.requestId === idempotencyKey
  );
  const savedAssistantMsg = conversation.messages.find(
    (msg) => msg.role === 'assistant' && msg.requestId === idempotencyKey
  );
  if (!savedUserMsg || !savedAssistantMsg) {
    return null;
  }
  return { savedUserMsg, savedAssistantMsg };
};

const VALID_EVIDENCE_STATUSES = new Set([
  'grounded',
  'assessment_backed',
  'general_explanation',
  'insufficient_evidence',
  'blocked',
  'unsupported',
  'error',
]);

const buildConversationAccessFilter = (user) => {
  if (user.role === USER_ROLES.ADMIN) {
    return { isDeleted: false };
  }
  return { ownerId: user._id, isDeleted: false };
};

const deriveConversationTitle = (query) => {
  const singleLine = String(query || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!singleLine) {
    return 'New conversation';
  }
  if (singleLine.length <= 64) {
    return singleLine;
  }
  return `${singleLine.slice(0, 61).trimEnd()}...`;
};

const normalizeCitations = (rawCitations) => {
  if (!Array.isArray(rawCitations)) {
    return [];
  }
  return rawCitations
    .filter((c) => c && typeof c === 'object' && c.chunkId && c.documentId)
    .slice(0, 12)
    .map((c) => ({
      chunkId: String(c.chunkId).slice(0, 160),
      documentId: String(c.documentId).slice(0, 80),
      documentTitle: String(c.documentTitle || 'Untitled Document').slice(0, 200),
      sourceFilename: String(c.sourceFilename || 'document.pdf').slice(0, 200),
      pageStart: Math.max(1, Number.parseInt(String(c.pageStart ?? 1), 10) || 1),
      pageEnd: Math.max(1, Number.parseInt(String(c.pageEnd ?? c.pageStart ?? 1), 10) || 1),
      sectionTitle: String(c.sectionTitle || '').slice(0, 200),
      score: typeof c.score === 'number' && Number.isFinite(c.score) ? Number(c.score.toFixed(6)) : null,
      excerpt: String(c.excerpt || '').slice(0, 600),
    }));
};

const normalizeRiskContextSummary = (raw) => {
  if (!raw || typeof raw !== 'object' || !raw.applicationId || !raw.assessmentId) {
    return null;
  }
  if (raw.riskLabel !== 'low_risk' && raw.riskLabel !== 'high_risk') {
    return null;
  }
  return {
    applicationId: String(raw.applicationId).slice(0, 40),
    assessmentId: String(raw.assessmentId).slice(0, 64),
    assessmentNumber: Number.parseInt(String(raw.assessmentNumber ?? 1), 10) || 1,
    modelName: String(raw.modelName || 'xgboost').slice(0, 64),
    modelVersion: String(raw.modelVersion || 'unknown').slice(0, 40),
    defaultProbability: Number(raw.defaultProbability),
    decisionThreshold: Number(raw.decisionThreshold),
    riskLabel: raw.riskLabel,
    baseValue: Number(raw.baseValue ?? 0),
    uncalibratedMargin: Number(raw.uncalibratedMargin ?? 0),
    uncalibratedProbability: Number(raw.uncalibratedProbability ?? 0),
    calibrationApplied: Boolean(raw.calibrationApplied),
    assessedAt: String(raw.assessedAt || ''),
  };
};

const validateLangGraphResponse = (data) => {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new ApiError(502, 'AI assistant service returned a malformed response.');
  }

  if (typeof data.answer !== 'string' || data.answer.trim().length === 0) {
    throw new ApiError(502, 'AI assistant service returned an empty or invalid answer.');
  }

  const evidenceStatus = VALID_EVIDENCE_STATUSES.has(data.evidenceStatus)
    ? data.evidenceStatus
    : 'general_explanation';

  return {
    answer: data.answer.trim().slice(0, 12000),
    citations: normalizeCitations(data.citations),
    intent: typeof data.intent === 'string' ? data.intent.slice(0, 64) : 'general_financial_question',
    usedRetrieval: Boolean(data.usedRetrieval),
    usedRiskTools: Boolean(data.usedRiskTools),
    evidenceStatus,
    validationStatus:
      typeof data.validationStatus === 'string' ? data.validationStatus.slice(0, 160) : 'validated',
    suggestedFollowUps: Array.isArray(data.suggestedFollowUps)
      ? data.suggestedFollowUps
          .filter((q) => typeof q === 'string' && q.trim())
          .map((q) => q.trim().slice(0, 180))
          .slice(0, 3)
      : [],
    riskContextSummary: normalizeRiskContextSummary(data.riskContextSummary),
    model: typeof data.model === 'string' ? data.model.slice(0, 80) : env.geminiGenerationModel,
  };
};

/**
 * Calls the dedicated Python LangGraph assistant microservice over HTTP.
 * Explicitly translates timeouts (504), outages (503), and invalid payloads (502).
 * Never substitutes fabricated answers.
 */
export const callLangGraphAssistant = async (
  payload,
  { fetchFn = globalThis.fetch, requestId } = {}
) => {
  if (!isInternalAuthConfigured()) {
    throw new ApiError(
      503,
      'INTERNAL_SERVICE_SECRET is not configured. Set a 32+ character shared secret in backend/.env and assistant-service/.env.'
    );
  }

  const url = `${env.langgraphServiceUrl}/chat`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.langgraphTimeoutMs);

  let response;
  try {
    response = await fetchFn(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Service-Token': env.internalServiceSecret,
        ...(requestId ? { 'X-Request-ID': requestId } : {}),
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw new ApiError(
        504,
        `AI assistant service timed out after ${Math.round(env.langgraphTimeoutMs / 1000)}s. Please try again.`
      );
    }
    throw new ApiError(
      503,
      'AI assistant service is currently unavailable. Verify that assistant-service is running.'
    );
  } finally {
    clearTimeout(timer);
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new ApiError(502, 'AI assistant service returned a non-JSON response.');
  }

  if (!response.ok) {
    const detailMsg =
      data?.detail?.message ||
      (typeof data?.detail === 'string' ? data.detail : null) ||
      data?.error?.message ||
      `AI assistant service failed with status ${response.status}.`;
    const mappedStatus = response.status >= 500 ? response.status : 502;
    throw new ApiError(mappedStatus, detailMsg);
  }

  return validateLangGraphResponse(data);
};

export const findConversationForUser = async ({ id, user }) => {
  assertValidObjectId(id, 'conversation');
  const conversation = await Conversation.findOne({
    _id: id,
    ...buildConversationAccessFilter(user),
  }).populate('ownerId', 'fullName email');

  if (!conversation) {
    throw new ApiError(404, 'Conversation not found.');
  }
  return conversation;
};

export const listConversations = async ({ user, page = 1, limit = 25 }) => {
  const parsedPage = Math.max(1, Number.parseInt(String(page), 10) || 1);
  const parsedLimit = Math.min(50, Math.max(1, Number.parseInt(String(limit), 10) || 25));
  const skip = (parsedPage - 1) * parsedLimit;

  const filter = buildConversationAccessFilter(user);

  const [items, totalRecords] = await Promise.all([
    Conversation.find(filter)
      .select('-messages')
      .sort({ lastMessageAt: -1 })
      .skip(skip)
      .limit(parsedLimit)
      .populate('ownerId', 'fullName email'),
    Conversation.countDocuments(filter),
  ]);

  const totalPages = Math.max(1, Math.ceil(totalRecords / parsedLimit));

  return {
    conversations: items.map((doc) => doc.toSummaryJSON()),
    pagination: {
      totalRecords,
      currentPage: parsedPage,
      totalPages,
      limit: parsedLimit,
      hasNextPage: parsedPage < totalPages,
      hasPrevPage: parsedPage > 1,
    },
  };
};

export const getConversationById = async ({ id, user }) => {
  const conversation = await findConversationForUser({ id, user });
  return conversation.toDetailJSON();
};

export const renameConversation = async ({ id, user, title }) => {
  const cleanTitle = typeof title === 'string' ? title.replace(/\s+/g, ' ').trim() : '';
  if (!cleanTitle) {
    throw new ApiError(400, 'Conversation title cannot be empty.');
  }
  if (cleanTitle.length > MAX_TITLE_LENGTH) {
    throw new ApiError(400, `Conversation title must not exceed ${MAX_TITLE_LENGTH} characters.`);
  }

  assertValidObjectId(id, 'conversation');
  const conversation = await Conversation.findOneAndUpdate(
    { _id: id, ...buildConversationAccessFilter(user) },
    { $set: { title: cleanTitle } },
    { new: true, runValidators: true }
  )
    .select('-messages')
    .populate('ownerId', 'fullName email');

  if (!conversation) {
    throw new ApiError(404, 'Conversation not found.');
  }

  return conversation.toSummaryJSON();
};

export const deleteConversation = async ({ id, user }) => {
  assertValidObjectId(id, 'conversation');
  const conversation = await Conversation.findOneAndUpdate(
    { _id: id, ...buildConversationAccessFilter(user) },
    { $set: { isDeleted: true, deletedAt: new Date() } },
    { new: true }
  ).select('_id conversationId');

  if (!conversation) {
    throw new ApiError(404, 'Conversation not found.');
  }

  return {
    id: conversation._id.toString(),
    conversationId: conversation.conversationId,
    deleted: true,
  };
};

/**
 * Handles a chat turn end-to-end with atomic MongoDB persistence (no transactions held during LLM calls):
 * 1. Validates query, optional hints, and optional idempotency key (never trusts client userId/userRole/history).
 * 2. Reads bounded prior turns from MongoDB and short-circuits duplicate retries if already persisted.
 * 3. Calls LangGraph assistant-service outside any DB write lock.
 * 4. Persists the [user, assistant] pair atomically using conditional findOneAndUpdate ($push/$inc/$max)
 *    or unique partial index for new conversations, preventing lost updates, interleaved pairs,
 *    duplicate retries, and resurrecting soft-deleted conversations.
 * 5. Records a non-PII audit event.
 */
export const sendAssistantMessage = async ({
  user,
  query,
  conversationId,
  applicationIdHint,
  documentIdFilter,
  idempotencyKey = null,
  requestId,
  assistantClient = callLangGraphAssistant,
}) => {
  const cleanQuery = typeof query === 'string' ? query.trim() : '';
  if (!cleanQuery) {
    throw new ApiError(400, 'Message cannot be empty.');
  }
  if (cleanQuery.length > MAX_QUERY_LENGTH) {
    throw new ApiError(400, `Message must not exceed ${MAX_QUERY_LENGTH} characters.`);
  }

  const cleanIdempotencyKey = normalizeIdempotencyKey(idempotencyKey);

  let cleanAppIdHint = null;
  if (applicationIdHint !== undefined && applicationIdHint !== null && applicationIdHint !== '') {
    const candidate = String(applicationIdHint).trim().toUpperCase();
    if (!APPLICATION_ID_PATTERN.test(candidate)) {
      throw new ApiError(400, 'Invalid applicationIdHint format. Expected FR-YYYY-XXXXXX.');
    }
    cleanAppIdHint = candidate;
  }

  let cleanDocFilter = null;
  if (documentIdFilter !== undefined && documentIdFilter !== null && documentIdFilter !== '') {
    assertValidObjectId(String(documentIdFilter), 'document');
    cleanDocFilter = String(documentIdFilter);
  }

  const accessFilter = buildConversationAccessFilter(user);
  let targetConversation = null;
  let isNewConversation = false;
  let targetHumanId = null;

  if (conversationId) {
    targetConversation = await findConversationForUser({ id: String(conversationId), user });
    targetHumanId = targetConversation.conversationId;

    // Deduplicate sequential retry before incurring another LLM call
    const existingTurn = findTurnByRequestId(targetConversation, cleanIdempotencyKey);
    if (existingTurn) {
      return formatTurnResponse({
        conversation: targetConversation,
        ...existingTurn,
      });
    }
  } else {
    if (cleanIdempotencyKey) {
      const existingNew = await Conversation.findOne({
        ownerId: user._id,
        initialRequestId: cleanIdempotencyKey,
        isDeleted: false,
      }).populate('ownerId', 'fullName email');

      if (existingNew) {
        const existingTurn = findTurnByRequestId(existingNew, cleanIdempotencyKey);
        if (existingTurn) {
          return formatTurnResponse({
            conversation: existingNew,
            ...existingTurn,
          });
        }
      }
    }
    targetHumanId = await generateConversationId();
    isNewConversation = true;
  }

  // Strictly load bounded conversation history from MongoDB (never trust client history)
  const boundedHistory = (targetConversation?.messages || [])
    .slice(-env.assistantMaxHistoryMessages)
    .map((msg) => ({
      role: msg.role,
      content: String(msg.content || '').slice(0, 4000),
    }));

  // Execute LangGraph/Gemini call strictly outside any MongoDB transaction or write lock
  const assistantResult = await assistantClient(
    {
      conversationId: targetHumanId,
      userId: user._id.toString(),
      userRole: user.role,
      query: cleanQuery,
      conversationHistory: boundedHistory,
      applicationIdHint: cleanAppIdHint,
      documentIdFilter: cleanDocFilter,
    },
    { requestId }
  );

  // Assign deterministic ObjectIds and commit-time timestamps right before atomic persistence
  const now = new Date();
  const userMessageId = new mongoose.Types.ObjectId();
  const assistantMessageId = new mongoose.Types.ObjectId();

  const userMessage = {
    _id: userMessageId,
    role: 'user',
    content: cleanQuery,
    requestId: cleanIdempotencyKey,
    createdAt: now,
  };
  const assistantMessage = {
    _id: assistantMessageId,
    role: 'assistant',
    content: assistantResult.answer,
    citations: assistantResult.citations,
    intent: assistantResult.intent,
    evidenceStatus: assistantResult.evidenceStatus,
    validationStatus: assistantResult.validationStatus,
    usedRetrieval: assistantResult.usedRetrieval,
    usedRiskTools: assistantResult.usedRiskTools,
    suggestedFollowUps: assistantResult.suggestedFollowUps,
    riskContextSummary: assistantResult.riskContextSummary,
    model: assistantResult.model,
    requestId: cleanIdempotencyKey,
    createdAt: new Date(now.getTime() + 1),
  };

  let persistedConversation = null;
  let savedUserMsg = null;
  let savedAssistantMsg = null;
  let deduplicated = false;

  if (isNewConversation) {
    try {
      const created = await Conversation.create({
        conversationId: targetHumanId,
        ownerId: user._id,
        title: deriveConversationTitle(cleanQuery),
        messages: [userMessage, assistantMessage],
        messageCount: 2,
        lastMessageAt: assistantMessage.createdAt,
        initialRequestId: cleanIdempotencyKey,
      });
      persistedConversation = await created.populate('ownerId', 'fullName email');
      savedUserMsg = persistedConversation.messages.id(userMessageId);
      savedAssistantMsg = persistedConversation.messages.id(assistantMessageId);
    } catch (error) {
      if (
        error?.code === 11000 &&
        cleanIdempotencyKey &&
        (!error.keyPattern || error.keyPattern.initialRequestId)
      ) {
        // Concurrent retry won initial conversation creation
        const winner = await Conversation.findOne({
          ownerId: user._id,
          initialRequestId: cleanIdempotencyKey,
          isDeleted: false,
        }).populate('ownerId', 'fullName email');

        const winningTurn = findTurnByRequestId(winner, cleanIdempotencyKey);
        if (winner && winningTurn) {
          return formatTurnResponse({
            conversation: winner,
            ...winningTurn,
          });
        }
        throw new ApiError(
          409,
          'Duplicate conversation creation conflicted with an existing or deleted conversation.'
        );
      }
      throw error;
    }
  } else {
    const atomicFilter = {
      _id: targetConversation._id,
      ...accessFilter,
      ...(cleanIdempotencyKey ? { 'messages.requestId': { $ne: cleanIdempotencyKey } } : {}),
    };

    persistedConversation = await Conversation.findOneAndUpdate(
      atomicFilter,
      {
        $push: {
          messages: {
            $each: [userMessage, assistantMessage],
          },
        },
        $inc: { messageCount: 2 },
        $max: { lastMessageAt: assistantMessage.createdAt },
      },
      { new: true, runValidators: true }
    ).populate('ownerId', 'fullName email');

    if (!persistedConversation) {
      // Distinguish concurrent idempotent retry vs. soft-deleted vs. ownership lost
      const latest = await Conversation.findOne({
        _id: targetConversation._id,
        ...(user.role === USER_ROLES.ADMIN ? {} : { ownerId: user._id }),
      }).populate('ownerId', 'fullName email');

      if (!latest) {
        throw new ApiError(404, 'Conversation not found.');
      }

      if (latest.isDeleted) {
        throw new ApiError(
          409,
          'Conversation was deleted before this message could be saved.'
        );
      }

      const winningTurn = findTurnByRequestId(latest, cleanIdempotencyKey);
      if (winningTurn) {
        persistedConversation = latest;
        savedUserMsg = winningTurn.savedUserMsg;
        savedAssistantMsg = winningTurn.savedAssistantMsg;
        deduplicated = true;
      } else {
        throw new ApiError(409, 'Conversation state changed concurrently. Please retry.');
      }
    } else {
      savedUserMsg = persistedConversation.messages.id(userMessageId);
      savedAssistantMsg = persistedConversation.messages.id(assistantMessageId);
    }
  }

  if (!deduplicated) {
    await recordAuditEvent({
      actorId: user._id,
      action: AUDIT_ACTIONS.ASSISTANT_CHATTED,
      targetType: 'Conversation',
      targetId: persistedConversation._id,
      targetApplicationId: persistedConversation.conversationId,
      metadata: {
        isNewConversation,
        intent: assistantResult.intent,
        evidenceStatus: assistantResult.evidenceStatus,
        usedRetrieval: assistantResult.usedRetrieval,
        usedRiskTools: assistantResult.usedRiskTools,
        citationCount: assistantResult.citations.length,
      },
    }).catch(() => {});
  }

  return formatTurnResponse({
    conversation: persistedConversation,
    savedUserMsg,
    savedAssistantMsg,
  });
};

/**
 * Fetches a single authorized, non-PII persisted RiskAssessment context
 * for the internal LangGraph tool endpoint. Never triggers a new ML assessment.
 */
export const getAuthorizedAssessmentContext = async ({ userId, userRole, applicationId }) => {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    throw new ApiError(400, 'Valid userId is required.');
  }
  if (userRole !== USER_ROLES.ANALYST && userRole !== USER_ROLES.ADMIN) {
    throw new ApiError(400, 'Valid userRole (analyst or admin) is required.');
  }

  const filter = {};
  if (userRole !== USER_ROLES.ADMIN) {
    filter.applicationOwnerId = new mongoose.Types.ObjectId(userId);
  }

  if (applicationId !== undefined && applicationId !== null && applicationId !== '') {
    const normalized = String(applicationId).trim().toUpperCase();
    if (!APPLICATION_ID_PATTERN.test(normalized)) {
      throw new ApiError(400, 'Invalid applicationId format. Expected FR-YYYY-XXXXXX.');
    }
    filter.applicationId = normalized;
  }

  const assessment = await RiskAssessment.findOne(filter)
    .sort({ assessedAt: -1, assessmentNumber: -1 })
    .lean();

  if (!assessment) {
    throw new ApiError(
      404,
      applicationId
        ? `No authorized persisted risk assessment found for application ${String(applicationId).toUpperCase()}.`
        : 'No authorized persisted risk assessments were found for your account.'
    );
  }

  const exp = assessment.explanation || {};

  // Strictly non-PII payload: model features, prediction, and TreeSHAP attributions only.
  return {
    assessment: {
      id: assessment._id.toString(),
      applicationId: assessment.applicationId,
      assessmentNumber: assessment.assessmentNumber,
      modelName: assessment.modelName,
      modelVersion: assessment.modelVersion,
      defaultProbability: assessment.defaultProbability,
      prediction: assessment.prediction,
      riskLabel: assessment.riskLabel,
      decisionThreshold: assessment.decisionThreshold,
      assessedAt:
        assessment.assessedAt instanceof Date
          ? assessment.assessedAt.toISOString()
          : String(assessment.assessedAt || ''),
      featureSnapshot: assessment.featureSnapshot || {},
      explanation: {
        method: exp.method || 'TreeSHAP',
        explanationSpace: exp.explanationSpace || 'log_odds_margin',
        calibrationApplied: Boolean(exp.calibrationApplied),
        calibrationNote:
          exp.calibrationNote ||
          'TreeSHAP explains uncalibrated XGBoost log-odds margin; final defaultProbability applies Isotonic Regression calibration.',
        baseValue: Number(exp.baseValue ?? 0),
        shapSum: Number(exp.shapSum ?? 0),
        uncalibratedMargin: Number(exp.uncalibratedMargin ?? 0),
        uncalibratedProbability: Number(exp.uncalibratedProbability ?? 0),
        additivityError: Number(exp.additivityError ?? 0),
        topRiskIncreasing: (exp.topRiskIncreasing || []).slice(0, 5),
        topRiskDecreasing: (exp.topRiskDecreasing || []).slice(0, 5),
      },
    },
  };
};
