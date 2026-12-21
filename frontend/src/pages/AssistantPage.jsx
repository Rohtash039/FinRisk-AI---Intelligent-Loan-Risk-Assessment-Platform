import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  FileText,
  History,
  Loader2,
  MessageSquarePlus,
  Pencil,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { ConfirmDialog, ErrorState, LoadingState, PageHeader } from '../components/common';
import { useAuth } from '../context/AuthContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import {
  createClientRequestId,
  deleteConversationRequest,
  getConversationRequest,
  listConversationsRequest,
  renameConversationRequest,
  sendAssistantMessageRequest,
} from '../services/assistantService';
import { listKnowledgeDocumentsRequest } from '../services/knowledgeService';

const MAX_QUERY_LENGTH = 4000;
const ASSISTANT_SESSION_KEY_PREFIX = 'finrisk_assistant_active_conv_';

const readSavedActiveConversationId = (storageKey) => {
  if (!storageKey) return null;
  try {
    return window.sessionStorage.getItem(storageKey) || null;
  } catch {
    return null;
  }
};

const writeSavedActiveConversationId = (storageKey, conversationId) => {
  if (!storageKey) return;
  try {
    if (conversationId) {
      window.sessionStorage.setItem(storageKey, conversationId);
    } else {
      window.sessionStorage.removeItem(storageKey);
    }
  } catch {
    // Ignore storage access errors in restricted environments
  }
};

const STARTER_PROMPTS = [
  {
    label: 'Policy lookup',
    text: 'What are the key debt-to-income and collateral requirements in our uploaded loan policy documents?',
  },
  {
    label: 'Explain risk assessment',
    text: 'Explain my latest loan risk assessment and which factors increased or decreased predicted default risk.',
  },
  {
    label: 'Calibration vs SHAP',
    text: 'How do Isotonic calibrated default probability and uncalibrated TreeSHAP log-odds contributions differ?',
  },
];

const EVIDENCE_BADGES = {
  grounded: {
    label: 'Grounded in Documents',
    className: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    icon: ShieldCheck,
  },
  assessment_backed: {
    label: 'Assessment-Backed',
    className: 'border-blue-200 bg-blue-50 text-blue-700',
    icon: FileText,
  },
  general_explanation: {
    label: 'General Explanation',
    className: 'border-slate-200 bg-slate-50 text-slate-700',
    icon: Sparkles,
  },
  insufficient_evidence: {
    label: 'Insufficient Evidence',
    className: 'border-amber-200 bg-amber-50 text-amber-800',
    icon: AlertTriangle,
  },
  blocked: {
    label: 'Safety Blocked',
    className: 'border-rose-200 bg-rose-50 text-rose-700',
    icon: ShieldAlert,
  },
  unsupported: {
    label: 'Unsupported Request',
    className: 'border-amber-200 bg-amber-50 text-amber-800',
    icon: AlertTriangle,
  },
  error: {
    label: 'Service Error',
    className: 'border-rose-200 bg-rose-50 text-rose-700',
    icon: AlertTriangle,
  },
};

const INTENT_LABELS = {
  financial_policy_question: 'Policy Question',
  document_question: 'Document Q&A',
  loan_risk_explanation: 'Risk Explanation',
  loan_assessment_lookup: 'Assessment Lookup',
  general_financial_question: 'General Finance',
  unsupported_request: 'Unsupported',
};

function formatDateTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function EvidenceBadge({ status }) {
  const cfg = EVIDENCE_BADGES[status];
  if (!cfg) return null;
  const Icon = cfg.icon;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${cfg.className}`}
    >
      <Icon className="h-3 w-3" />
      {cfg.label}
    </span>
  );
}

function RiskContextCard({ summary }) {
  if (!summary) return null;
  const isHigh = summary.riskLabel === 'high_risk';
  const pct = (val) => `${(Number(val) * 100).toFixed(2)}%`;

  return (
    <div className="mt-3 rounded-lg border border-blue-200/80 bg-blue-50/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-ink">
            Persisted Risk Assessment · {summary.applicationId}
          </span>
          <span className="rounded bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary border border-line">
            #{summary.assessmentNumber} · {summary.modelName}{' '}
            {String(summary.modelVersion || '').startsWith('v')
              ? summary.modelVersion
              : `v${summary.modelVersion}`}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
              isHigh ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'
            }`}
          >
            {isHigh ? 'High Risk' : 'Low Risk'}
          </span>
          <Link
            to={`/assessments/${summary.assessmentId}`}
            className="text-[11px] font-medium text-accent hover:underline"
          >
            View full SHAP
          </Link>
        </div>
      </div>

      <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded border border-line bg-surface px-2.5 py-1.5">
          <div className="text-[10px] uppercase tracking-wide text-ink-muted">
            Calibrated Prob.
          </div>
          <div className="font-mono text-xs font-semibold text-ink">
            {pct(summary.defaultProbability)}
          </div>
        </div>
        <div className="rounded border border-line bg-surface px-2.5 py-1.5">
          <div className="text-[10px] uppercase tracking-wide text-ink-muted">Threshold</div>
          <div className="font-mono text-xs font-semibold text-ink">
            {pct(summary.decisionThreshold)}
          </div>
        </div>
        <div className="rounded border border-line bg-surface px-2.5 py-1.5">
          <div className="text-[10px] uppercase tracking-wide text-ink-muted">
            SHAP Base Log-Odds
          </div>
          <div className="font-mono text-xs font-semibold text-ink">
            {Number(summary.baseValue).toFixed(6)}
          </div>
        </div>
        <div className="rounded border border-line bg-surface px-2.5 py-1.5">
          <div className="text-[10px] uppercase tracking-wide text-ink-muted">
            Uncalibrated Margin
          </div>
          <div className="font-mono text-xs font-semibold text-ink">
            {Number(summary.uncalibratedMargin).toFixed(4)} ({pct(summary.uncalibratedProbability)})
          </div>
        </div>
      </div>

      <p className="mt-2 text-[11px] leading-snug text-ink-secondary">
        Note: Default probability uses Isotonic calibration, whereas TreeSHAP contributions are
        computed in the underlying uncalibrated XGBoost log-odds space and are not direct probability
        deltas.
      </p>
    </div>
  );
}

function CitationList({ citations }) {
  const [expanded, setExpanded] = useState(false);
  if (!citations || citations.length === 0) return null;

  return (
    <div className="mt-3 rounded-lg border border-line bg-canvas/60">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-medium text-ink hover:bg-canvas"
      >
        <span className="inline-flex items-center gap-1.5">
          <BookOpen className="h-3.5 w-3.5 text-accent" />
          Verified Sources ({citations.length})
        </span>
        {expanded ? (
          <ChevronUp className="h-3.5 w-3.5 text-ink-muted" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 text-ink-muted" />
        )}
      </button>

      {expanded && (
        <div className="divide-y divide-line border-t border-line">
          {citations.map((cit) => {
            const pageLabel =
              cit.pageStart === cit.pageEnd
                ? `Page ${cit.pageStart}`
                : `Pages ${cit.pageStart}–${cit.pageEnd}`;
            return (
              <div key={cit.chunkId} className="px-3 py-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-ink">
                    {cit.documentTitle}{' '}
                    <span className="font-mono text-[10px] font-normal text-ink-muted">
                      ({cit.documentId})
                    </span>
                  </div>
                  <div className="flex items-center gap-2 font-mono text-[10px] text-ink-secondary">
                    <span className="rounded border border-line bg-surface px-1.5 py-0.5">
                      {pageLabel}
                    </span>
                    {typeof cit.score === 'number' && (
                      <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-emerald-700">
                        score {cit.score.toFixed(4)}
                      </span>
                    )}
                  </div>
                </div>
                {cit.sectionTitle && (
                  <div className="mt-1 text-[11px] font-medium text-ink-secondary">
                    Section: {cit.sectionTitle}
                  </div>
                )}
                {cit.excerpt && (
                  <p className="mt-1.5 whitespace-pre-wrap rounded border border-line bg-surface px-2.5 py-1.5 text-[11px] leading-relaxed text-ink-secondary">
                    {cit.excerpt}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function AssistantPage() {
  useDocumentTitle('AI Financial Assistant');
  const { user } = useAuth();
  const activeSessionKey = user?.id ? `${ASSISTANT_SESSION_KEY_PREFIX}${user.id}` : null;

  const [conversations, setConversations] = useState([]);
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState('');

  const [activeId, setActiveId] = useState(() => readSavedActiveConversationId(activeSessionKey));
  const [activeConv, setActiveConv] = useState(null);
  const [loadingThread, setLoadingThread] = useState(false);

  const [readyDocs, setReadyDocs] = useState([]);
  const [applicationIdHint, setApplicationIdHint] = useState('');
  const [documentIdFilter, setDocumentIdFilter] = useState('');

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [retrySubmission, setRetrySubmission] = useState(null);

  const [editingId, setEditingId] = useState(null);
  const [editTitle, setEditTitle] = useState('');
  const [savingTitle, setSavingTitle] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false);
  const messagesEndRef = useRef(null);
  const sendingRef = useRef(false);

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, []);

  const fetchConversations = useCallback(async () => {
    setLoadingList(true);
    setListError('');
    try {
      const data = await listConversationsRequest({ page: 1, limit: 40 });
      setConversations(data?.conversations || []);
    } catch (err) {
      setListError(
        err?.response?.data?.error?.message || 'Unable to load conversation history.'
      );
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    fetchConversations();
    listKnowledgeDocumentsRequest({ status: 'ready', limit: 50 })
      .then((data) => setReadyDocs(data?.documents || []))
      .catch(() => setReadyDocs([]));
  }, [fetchConversations]);

  // Restore the user's active conversation when returning from another tab
  // (cleared strictly by clicking New Chat, deleting the thread, or signing out).
  useEffect(() => {
    const savedId = readSavedActiveConversationId(activeSessionKey);
    if (!savedId) return;

    let cancelled = false;
    setActiveId(savedId);
    setLoadingThread(true);
    getConversationRequest(savedId)
      .then((conv) => {
        if (!cancelled && conv) {
          setActiveConv(conv);
        }
      })
      .catch(() => {
        if (!cancelled) {
          writeSavedActiveConversationId(activeSessionKey, null);
          setActiveId(null);
          setActiveConv(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingThread(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeSessionKey]);

  useEffect(() => {
    if (activeConv?.messages?.length) {
      scrollToBottom();
    }
  }, [activeConv?.messages?.length, sending, scrollToBottom]);

  const selectConversation = async (id) => {
    setActiveId(id);
    writeSavedActiveConversationId(activeSessionKey, id);
    setSendError('');
    setRetrySubmission(null);
    setLoadingThread(true);
    setMobileHistoryOpen(false);
    try {
      const conv = await getConversationRequest(id);
      setActiveConv(conv);
    } catch (err) {
      setSendError(err?.response?.data?.error?.message || 'Failed to load conversation.');
      setActiveConv(null);
    } finally {
      setLoadingThread(false);
    }
  };

  const handleNewConversation = () => {
    setActiveId(null);
    setActiveConv(null);
    writeSavedActiveConversationId(activeSessionKey, null);
    setSendError('');
    setRetrySubmission(null);
    setMobileHistoryOpen(false);
  };

  const handleSend = async (overrideQuery, explicitRetry = null) => {
    const rawQuery = explicitRetry
      ? explicitRetry.query
      : typeof overrideQuery === 'string'
        ? overrideQuery
        : draft;
    const text = rawQuery.trim();
    if (!text || sendingRef.current) return;

    const targetConversationId = explicitRetry ? explicitRetry.conversationId : activeId;
    const targetAppHint = (
      explicitRetry ? explicitRetry.applicationIdHint : applicationIdHint
    )
      .trim()
      .toUpperCase();
    const targetDocFilter = explicitRetry ? explicitRetry.documentIdFilter : documentIdFilter;

    // Reuse the original idempotency key ONLY when retrying the exact failed logical request.
    const matchesPendingRetry =
      retrySubmission &&
      retrySubmission.query === text &&
      retrySubmission.conversationId === targetConversationId &&
      retrySubmission.applicationIdHint === targetAppHint &&
      retrySubmission.documentIdFilter === targetDocFilter;

    const clientRequestId = explicitRetry
      ? explicitRetry.key
      : matchesPendingRetry
        ? retrySubmission.key
        : createClientRequestId();

    const submissionRecord = {
      key: clientRequestId,
      query: text,
      conversationId: targetConversationId,
      applicationIdHint: targetAppHint,
      documentIdFilter: targetDocFilter,
    };

    sendingRef.current = true;
    setSending(true);
    setSendError('');
    if (!explicitRetry && typeof overrideQuery !== 'string') {
      setDraft('');
    }

    try {
      const result = await sendAssistantMessageRequest({
        query: text,
        conversationId: targetConversationId,
        applicationIdHint: targetAppHint,
        documentIdFilter: targetDocFilter,
        clientRequestId,
      });

      setRetrySubmission(null);

      const updatedSummary = result.conversation;
      setActiveId(updatedSummary.id);
      writeSavedActiveConversationId(activeSessionKey, updatedSummary.id);
      setActiveConv((prev) => {
        const priorMessages = prev && prev.id === updatedSummary.id ? prev.messages || [] : [];
        return {
          ...updatedSummary,
          messages: [...priorMessages, result.userMessage, result.assistantMessage],
        };
      });

      setConversations((prev) => {
        const remaining = prev.filter((c) => c.id !== updatedSummary.id);
        return [updatedSummary, ...remaining];
      });
    } catch (err) {
      const message =
        err?.response?.data?.error?.message ||
        err?.message ||
        'Unable to reach the AI assistant service.';
      setSendError(message);
      setRetrySubmission(submissionRecord);
      if (!explicitRetry && typeof overrideQuery !== 'string') {
        setDraft(text);
      }
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const startRename = (conv, e) => {
    e.stopPropagation();
    setEditingId(conv.id);
    setEditTitle(conv.title);
  };

  const submitRename = async (id, e) => {
    e.stopPropagation();
    const cleaned = editTitle.trim();
    if (!cleaned || savingTitle) return;
    setSavingTitle(true);
    try {
      const updated = await renameConversationRequest({ id, title: cleaned });
      setConversations((prev) => prev.map((c) => (c.id === id ? updated : c)));
      if (activeConv?.id === id) {
        setActiveConv((prev) => (prev ? { ...prev, title: updated.title } : prev));
      }
      setEditingId(null);
    } catch (err) {
      setSendError(err?.response?.data?.error?.message || 'Unable to rename conversation.');
    } finally {
      setSavingTitle(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await deleteConversationRequest(deleteTarget.id);
      setConversations((prev) => prev.filter((c) => c.id !== deleteTarget.id));
      if (activeId === deleteTarget.id) {
        setActiveId(null);
        setActiveConv(null);
        writeSavedActiveConversationId(activeSessionKey, null);
      }
      setDeleteTarget(null);
    } catch (err) {
      setSendError(err?.response?.data?.error?.message || 'Unable to delete conversation.');
    } finally {
      setDeleting(false);
    }
  };

  const messages = activeConv?.messages || [];

  return (
    <div className="flex h-[calc(100vh-8rem)] min-h-[600px] flex-col">
      <PageHeader
        title="AI Financial Assistant"
        description="Get evidence-based answers to financial policy questions and clear explanations of borrower risk assessments using AI."
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileHistoryOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-2 text-xs font-medium text-ink hover:bg-canvas lg:hidden"
            >
              <History className="h-3.5 w-3.5" />
              History
            </button>
            <button
              type="button"
              onClick={handleNewConversation}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-white hover:bg-accent-hover"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              New Chat
            </button>
          </div>
        }
      />

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Conversation History Sidebar */}
        <aside
          className={`${
            mobileHistoryOpen ? 'flex' : 'hidden'
          } min-h-0 flex-col rounded-xl border border-line bg-surface shadow-card lg:col-span-3 lg:flex`}
        >
          <div className="flex items-center justify-between border-b border-line px-3.5 py-2.5">
            <span className="text-xs font-semibold text-ink">Conversations</span>
            <span className="font-mono text-[10px] text-ink-muted">{conversations.length}</span>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {loadingList ? (
              <LoadingState compact label="Loading conversations..." />
            ) : listError ? (
              <ErrorState compact message={listError} onRetry={fetchConversations} />
            ) : conversations.length === 0 ? (
              <div className="px-3 py-8 text-center text-xs text-ink-muted">
                No conversations yet. Ask a question to start a persisted session.
              </div>
            ) : (
              <ul className="space-y-1">
                {conversations.map((conv) => {
                  const isActive = conv.id === activeId;
                  const isEditing = editingId === conv.id;
                  return (
                    <li key={conv.id}>
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => !isEditing && selectConversation(conv.id)}
                        onKeyDown={(e) => {
                          if (!isEditing && (e.key === 'Enter' || e.key === ' ')) {
                            selectConversation(conv.id);
                          }
                        }}
                        className={`group flex w-full cursor-pointer items-start justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors ${
                          isActive
                            ? 'bg-accent/10 text-ink ring-1 ring-accent/20'
                            : 'text-ink-secondary hover:bg-canvas hover:text-ink'
                        }`}
                      >
                        {isEditing ? (
                          <div
                            className="flex w-full items-center gap-1"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="text"
                              value={editTitle}
                              maxLength={120}
                              autoFocus
                              onChange={(e) => setEditTitle(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') submitRename(conv.id, e);
                                if (e.key === 'Escape') setEditingId(null);
                              }}
                              className="w-full rounded border border-line bg-surface px-2 py-1 text-xs text-ink focus:border-accent focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={(e) => submitRename(conv.id, e)}
                              disabled={savingTitle}
                              className="rounded p-1 text-emerald-700 hover:bg-emerald-50"
                              aria-label="Save title"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingId(null);
                              }}
                              className="rounded p-1 text-ink-muted hover:bg-canvas"
                              aria-label="Cancel rename"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-xs font-medium text-ink">
                                {conv.title}
                              </div>
                              <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] text-ink-muted">
                                <span>{conv.conversationId}</span>
                                <span>·</span>
                                <span>{conv.messageCount} msgs</span>
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                              <button
                                type="button"
                                onClick={(e) => startRename(conv, e)}
                                className="rounded p-1 text-ink-muted hover:bg-surface hover:text-ink"
                                aria-label="Rename conversation"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDeleteTarget(conv);
                                }}
                                className="rounded p-1 text-ink-muted hover:bg-rose-50 hover:text-rose-600"
                                aria-label="Delete conversation"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>

        {/* Main Chat Panel */}
        <section className="flex min-h-0 flex-col rounded-xl border border-line bg-surface shadow-card lg:col-span-9">
          {/* Context Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-ink">
                {activeConv ? activeConv.title : 'New FinRisk Assistant Session'}
              </div>
              <div className="text-[11px] text-ink-muted">
                {activeConv
                  ? `${activeConv.conversationId} · Conversation history saved`
                  : 'Answers cite only retrieved PDF chunks and persisted risk assessments.'}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={applicationIdHint}
                onChange={(e) => setApplicationIdHint(e.target.value)}
                placeholder="App ID (FR-2026-000001)"
                className="w-44 rounded-lg border border-line bg-canvas px-2.5 py-1.5 font-mono text-[11px] text-ink placeholder:text-ink-muted focus:border-accent focus:bg-surface focus:outline-none"
                aria-label="Optional Application ID context"
              />
              <select
                value={documentIdFilter}
                onChange={(e) => setDocumentIdFilter(e.target.value)}
                className="max-w-[200px] rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-[11px] text-ink focus:border-accent focus:bg-surface focus:outline-none"
                aria-label="Filter policy document scope"
              >
                <option value="">All ready documents</option>
                {readyDocs.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.title} ({doc.documentId})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Message Stream */}
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
            {loadingThread ? (
              <LoadingState label="Loading conversation messages..." />
            ) : messages.length === 0 && !sending ? (
              <div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center py-8 text-center">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent/10 text-accent">
                  <Sparkles className="h-5 w-5" />
                </div>
                <h2 className="mt-3 text-base font-semibold text-ink">
                  Ask FinRisk AI about policies or risk assessments
                </h2>
                <p className="mt-1.5 max-w-lg text-xs leading-relaxed text-ink-secondary">
                  Ask questions about financial policies or existing risk assessments. Responses are
                  grounded in approved knowledge-base documents and verified assessment data, with
                  supporting citations where available.
                </p>

                <div className="mt-6 grid w-full gap-2.5 sm:grid-cols-3">
                  {STARTER_PROMPTS.map((starter) => (
                    <button
                      key={starter.label}
                      type="button"
                      onClick={() => handleSend(starter.text)}
                      className="rounded-lg border border-line bg-canvas/70 p-3 text-left transition-colors hover:border-accent/40 hover:bg-surface"
                    >
                      <div className="text-[11px] font-semibold text-accent">{starter.label}</div>
                      <p className="mt-1 text-[11px] leading-snug text-ink-secondary">
                        {starter.text}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="mx-auto max-w-3xl space-y-4">
                {messages.map((msg) => {
                  const isUser = msg.role === 'user';
                  return (
                    <div
                      key={msg.id}
                      className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                    >
                      {isUser ? (
                        <div className="max-w-[82%] rounded-xl rounded-tr-sm bg-accent px-4 py-2.5 text-sm leading-relaxed text-white shadow-sm">
                          <div className="whitespace-pre-wrap">{msg.content}</div>
                          <div className="mt-1 text-right text-[10px] text-white/75">
                            {formatDateTime(msg.createdAt)}
                          </div>
                        </div>
                      ) : (
                        <div className="w-full max-w-[92%] rounded-xl rounded-tl-sm border border-line bg-canvas/40 px-4 py-3 text-sm text-ink shadow-sm">
                          <div className="mb-2 flex flex-wrap items-center gap-2">
                            <EvidenceBadge status={msg.evidenceStatus} />
                            {msg.intent && (
                              <span className="rounded border border-line bg-surface px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary">
                                {INTENT_LABELS[msg.intent] || msg.intent}
                              </span>
                            )}
                            {msg.validationStatus && msg.validationStatus !== 'validated' && (
                              <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] text-amber-800">
                                {msg.validationStatus}
                              </span>
                            )}
                          </div>

                          <div className="whitespace-pre-wrap text-[13px] leading-relaxed text-ink">
                            {msg.content}
                          </div>

                          <RiskContextCard summary={msg.riskContextSummary} />
                          <CitationList citations={msg.citations} />

                          {msg.suggestedFollowUps?.length > 0 && (
                            <div className="mt-3 flex flex-wrap gap-1.5">
                              {msg.suggestedFollowUps.map((followUp) => (
                                <button
                                  key={followUp}
                                  type="button"
                                  disabled={sending}
                                  onClick={() => handleSend(followUp)}
                                  className="rounded-full border border-line bg-surface px-2.5 py-1 text-[11px] text-ink-secondary transition-colors hover:border-accent/40 hover:text-accent disabled:opacity-50"
                                >
                                  {followUp}
                                </button>
                              ))}
                            </div>
                          )}

                          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-line/60 pt-2 text-[10px] text-ink-muted">
                            <span>
                              {msg.model || 'gemini-2.5-flash'} ·{' '}
                              {msg.usedRetrieval ? 'Vector search used' : 'No doc search'} ·{' '}
                              {msg.usedRiskTools ? 'Risk tool used' : 'No risk tool'}
                            </span>
                            <span>{formatDateTime(msg.createdAt)}</span>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}

                {sending && (
                  <div className="flex justify-start">
                    <div className="inline-flex items-center gap-2.5 rounded-xl rounded-tl-sm border border-line bg-canvas/50 px-4 py-3 text-xs text-ink-secondary">
                      <Loader2 className="h-4 w-4 animate-spin text-accent" />
                      <span>
                        Running LangGraph workflow (intent routing, retrieval, grounding check &
                        Gemini 2.5 Flash)...
                      </span>
                    </div>
                  </div>
                )}

                <div ref={messagesEndRef} />
              </div>
            )}
          </div>

          {/* Error Banner */}
          {sendError && (
            <div className="mx-4 mb-2 flex items-start justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{sendError}</span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {retrySubmission && (
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => handleSend(null, retrySubmission)}
                    className="rounded border border-rose-300 bg-surface px-2 py-0.5 text-[11px] font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                  >
                    Retry
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSendError('')}
                  className="rounded p-0.5 text-rose-700 hover:bg-rose-100"
                  aria-label="Dismiss error"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Composer */}
          <div className="border-t border-line bg-surface p-3">
            <div className="mx-auto max-w-3xl">
              <div className="flex items-end gap-2">
                <textarea
                  rows={2}
                  value={draft}
                  maxLength={MAX_QUERY_LENGTH}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={handleKeyDown}
                  disabled={sending}
                  placeholder="Ask about uploaded loan policies, RBI circulars, or an authorized risk assessment..."
                  className="min-h-[48px] max-h-36 flex-1 resize-y rounded-lg border border-line bg-canvas/60 px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:bg-surface focus:outline-none disabled:opacity-60"
                />
                <button
                  type="button"
                  onClick={() => handleSend()}
                  disabled={sending || !draft.trim()}
                  className="inline-flex h-12 items-center gap-1.5 rounded-lg bg-accent px-4 text-xs font-semibold text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {sending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  Send
                </button>
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[10px] text-ink-muted">
                <span>
                  Assistant responses are informational only and do not constitute official credit
                  approvals or legal advice.
                </span>
                <span className="font-mono">
                  {draft.length}/{MAX_QUERY_LENGTH}
                </span>
              </div>
            </div>
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Conversation"
        description={
          deleteTarget
            ? `Are you sure you want to delete "${deleteTarget.title}" (${deleteTarget.conversationId})? It will be removed from your assistant history.`
            : ''
        }
        confirmLabel="Delete"
        danger
        loading={deleting}
        onConfirm={confirmDelete}
        onCancel={() => !deleting && setDeleteTarget(null)}
      />
    </div>
  );
}
