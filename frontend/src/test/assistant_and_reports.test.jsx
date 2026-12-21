import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u1', fullName: 'Ada Analyst', email: 'ada@finrisk.test', role: 'analyst' },
    isAuthenticated: true,
    loading: false,
  }),
}));

vi.mock('../services/assistantService', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    listConversationsRequest: vi.fn(),
    getConversationRequest: vi.fn(),
    renameConversationRequest: vi.fn(),
    deleteConversationRequest: vi.fn(),
    sendAssistantMessageRequest: vi.fn(),
  };
});

vi.mock('../services/knowledgeService', () => ({
  listKnowledgeDocumentsRequest: vi.fn(),
}));

vi.mock('../services/reportService', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    listReportsRequest: vi.fn(),
    generateRiskAssessmentReportRequest: vi.fn(),
    generateCreditMemoReportRequest: vi.fn(),
    deleteReportRequest: vi.fn(),
    downloadReportFileRequest: vi.fn(),
    exportCsvRequest: vi.fn(),
  };
});

vi.mock('../services/assessmentService', () => ({
  listAssessmentsRequest: vi.fn(),
}));

vi.mock('../services/applicationService', () => ({
  listApplicationsRequest: vi.fn(),
}));

import { AssistantPage } from '../pages/AssistantPage';
import { ReportsPage } from '../pages/ReportsPage';
import {
  getConversationRequest,
  listConversationsRequest,
  sendAssistantMessageRequest,
} from '../services/assistantService';
import { listKnowledgeDocumentsRequest } from '../services/knowledgeService';
import { listApplicationsRequest } from '../services/applicationService';
import { listAssessmentsRequest } from '../services/assessmentService';
import {
  exportCsvRequest,
  generateRiskAssessmentReportRequest,
  listReportsRequest,
} from '../services/reportService';

describe('AssistantPage (unit tests with mocked network boundaries)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
  });

  const makeTurnResponse = (convId, userText, assistantText, msgNum = 1) => ({
    conversation: {
      id: convId,
      conversationId: 'CV-2026-000001',
      title: userText,
      messageCount: msgNum * 2,
      lastMessageAt: new Date().toISOString(),
    },
    userMessage: {
      id: `u-${msgNum}`,
      role: 'user',
      content: userText,
      createdAt: new Date().toISOString(),
    },
    assistantMessage: {
      id: `a-${msgNum}`,
      role: 'assistant',
      content: assistantText,
      intent: 'financial_policy_question',
      evidenceStatus: 'grounded',
      validationStatus: 'validated',
      usedRetrieval: true,
      usedRiskTools: false,
      citations: [],
      suggestedFollowUps: [],
      model: 'gemini-2.5-flash',
      createdAt: new Date().toISOString(),
    },
  });

  it('sends a question and renders grounded answer, risk context card, and expandable verified citations', async () => {
    const user = userEvent.setup();
    listConversationsRequest.mockResolvedValueOnce({ conversations: [] });
    listKnowledgeDocumentsRequest.mockResolvedValueOnce({ documents: [] });
    sendAssistantMessageRequest.mockResolvedValueOnce({
      conversation: {
        id: 'c1',
        conversationId: 'CV-2026-000001',
        title: 'Max DTI question',
        messageCount: 2,
        lastMessageAt: new Date().toISOString(),
      },
      userMessage: {
        id: 'm1',
        role: 'user',
        content: 'What is our max DTI?',
        createdAt: new Date().toISOString(),
      },
      assistantMessage: {
        id: 'm2',
        role: 'assistant',
        content: 'Max salaried DTI is 42% per Credit Policy 2026.',
        intent: 'financial_policy_question',
        evidenceStatus: 'grounded',
        validationStatus: 'validated',
        usedRetrieval: true,
        usedRiskTools: true,
        citations: [
          {
            chunkId: 'KD-2026-000001_c0',
            documentId: 'KD-2026-000001',
            documentTitle: 'Credit Policy 2026',
            sourceFilename: 'policy.pdf',
            pageStart: 2,
            pageEnd: 2,
            sectionTitle: 'DTI Thresholds',
            score: 0.9123,
            excerpt: 'Maximum allowable DTI is strictly 42 percent.',
          },
        ],
        riskContextSummary: {
          applicationId: 'FR-2026-000001',
          assessmentId: 'a1',
          assessmentNumber: 1,
          modelName: 'xgboost',
          modelVersion: 'v1.0.0',
          defaultProbability: 0.3125,
          decisionThreshold: 0.2252,
          riskLabel: 'high_risk',
          baseValue: 0.001883,
          uncalibratedMargin: 0.34,
          uncalibratedProbability: 0.584,
          calibrationApplied: true,
          assessedAt: new Date().toISOString(),
        },
        suggestedFollowUps: ['Ask about collateral'],
        model: 'gemini-2.5-flash',
        createdAt: new Date().toISOString(),
      },
    });

    render(
      <MemoryRouter>
        <AssistantPage />
      </MemoryRouter>
    );

    const textarea = await screen.findByPlaceholderText(/ask about uploaded loan policies/i);
    await user.type(textarea, 'What is our max DTI?');
    await user.click(screen.getByRole('button', { name: /^send$/i }));

    await waitFor(() => {
      expect(screen.getByText(/Max salaried DTI is 42%/i)).toBeInTheDocument();
      expect(screen.getByText(/Grounded in Documents/i)).toBeInTheDocument();
      expect(screen.getByText(/0\.001883/)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /verified sources \(1\)/i }));
    expect(screen.getByText(/Maximum allowable DTI is strictly 42 percent/i)).toBeInTheDocument();
  });

  it('reuses the original clientRequestId on Retry after failure and generates a new key for the next message', async () => {
    const user = userEvent.setup();
    listConversationsRequest.mockResolvedValueOnce({ conversations: [] });
    listKnowledgeDocumentsRequest.mockResolvedValueOnce({ documents: [] });

    sendAssistantMessageRequest
      .mockRejectedValueOnce({ message: 'Network Error' })
      .mockResolvedValueOnce(makeTurnResponse('c1', 'What is max DTI?', 'Max DTI is 42%.', 1))
      .mockResolvedValueOnce(makeTurnResponse('c1', 'What is min score?', 'Min score is 660.', 2));

    render(
      <MemoryRouter>
        <AssistantPage />
      </MemoryRouter>
    );

    const textarea = await screen.findByPlaceholderText(/ask about uploaded loan policies/i);
    await user.type(textarea, 'What is max DTI?');
    await user.click(screen.getByRole('button', { name: /^send$/i }));

    await waitFor(() => {
      expect(screen.getByText(/Network Error/i)).toBeInTheDocument();
    });

    const firstKey = sendAssistantMessageRequest.mock.calls[0][0].clientRequestId;
    expect(firstKey).toBeTruthy();

    // Retry via explicit Retry button must reuse exact same idempotency key
    await user.click(screen.getByRole('button', { name: /^retry$/i }));

    await waitFor(() => {
      expect(screen.getByText('Max DTI is 42%.')).toBeInTheDocument();
    });

    const retryKey = sendAssistantMessageRequest.mock.calls[1][0].clientRequestId;
    expect(retryKey).toBe(firstKey);

    // Sending a genuinely new follow-up message must use a brand-new key
    await user.type(textarea, 'What is min score?');
    await user.click(screen.getByRole('button', { name: /^send$/i }));

    await waitFor(() => {
      expect(screen.getByText('Min score is 660.')).toBeInTheDocument();
    });

    const nextKey = sendAssistantMessageRequest.mock.calls[2][0].clientRequestId;
    expect(nextKey).toBeTruthy();
    expect(nextKey).not.toBe(firstKey);
  });

  it('reuses the original key when re-clicking Send with unchanged draft after failure, and changes key if edited', async () => {
    const user = userEvent.setup();
    listConversationsRequest.mockResolvedValueOnce({ conversations: [] });
    listKnowledgeDocumentsRequest.mockResolvedValueOnce({ documents: [] });

    sendAssistantMessageRequest
      .mockRejectedValueOnce({ message: 'Service timed out.' })
      .mockRejectedValueOnce({ message: 'Service timed out again.' })
      .mockResolvedValueOnce(makeTurnResponse('c1', 'Edited question', 'Answer to edited question', 1));

    render(
      <MemoryRouter>
        <AssistantPage />
      </MemoryRouter>
    );

    const textarea = await screen.findByPlaceholderText(/ask about uploaded loan policies/i);
    await user.type(textarea, 'Original question');
    await user.click(screen.getByRole('button', { name: /^send$/i }));

    await waitFor(() => {
      expect(screen.getByText(/Service timed out\./i)).toBeInTheDocument();
    });
    const key1 = sendAssistantMessageRequest.mock.calls[0][0].clientRequestId;

    // Re-click Send without changing draft -> same key
    await user.click(screen.getByRole('button', { name: /^send$/i }));
    await waitFor(() => {
      expect(screen.getByText(/Service timed out again\./i)).toBeInTheDocument();
    });
    const key2 = sendAssistantMessageRequest.mock.calls[1][0].clientRequestId;
    expect(key2).toBe(key1);

    // Edit draft -> different logical message -> new key
    await user.clear(textarea);
    await user.type(textarea, 'Edited question');
    await user.click(screen.getByRole('button', { name: /^send$/i }));
    await waitFor(() => {
      expect(screen.getByText('Answer to edited question')).toBeInTheDocument();
    });
    const key3 = sendAssistantMessageRequest.mock.calls[2][0].clientRequestId;
    expect(key3).not.toBe(key1);
  });

  it('prevents duplicate rapid double-click submissions and never reuses keys after New Chat', async () => {
    const user = userEvent.setup();
    listConversationsRequest.mockResolvedValueOnce({ conversations: [] });
    listKnowledgeDocumentsRequest.mockResolvedValueOnce({ documents: [] });

    let resolveFirst;
    const firstPending = new Promise((resolve) => {
      resolveFirst = resolve;
    });

    sendAssistantMessageRequest
      .mockImplementationOnce(() => firstPending)
      .mockResolvedValueOnce(makeTurnResponse('c2', 'Fresh chat question', 'Fresh answer', 1));

    render(
      <MemoryRouter>
        <AssistantPage />
      </MemoryRouter>
    );

    const textarea = await screen.findByPlaceholderText(/ask about uploaded loan policies/i);
    await user.type(textarea, 'Rapid question');
    const sendBtn = screen.getByRole('button', { name: /^send$/i });
    await user.dblClick(sendBtn);

    expect(sendAssistantMessageRequest).toHaveBeenCalledTimes(1);
    const rapidKey1 = sendAssistantMessageRequest.mock.calls[0][0].clientRequestId;

    resolveFirst(makeTurnResponse('c1', 'Rapid question', 'Rapid answer', 1));
    await waitFor(() => {
      expect(screen.getByText('Rapid answer')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /new chat/i }));
    await user.type(textarea, 'Fresh chat question');
    await user.click(screen.getByRole('button', { name: /^send$/i }));

    await waitFor(() => {
      expect(screen.getByText('Fresh answer')).toBeInTheDocument();
    });

    const rapidKey2 = sendAssistantMessageRequest.mock.calls[1][0].clientRequestId;
    expect(rapidKey2).not.toBe(rapidKey1);
  });

  it('restores the active conversation when switching back to AI Assistant and clears it only on New Chat', async () => {
    const user = userEvent.setup();
    listConversationsRequest.mockResolvedValue({ conversations: [] });
    listKnowledgeDocumentsRequest.mockResolvedValue({ documents: [] });
    sendAssistantMessageRequest.mockResolvedValueOnce(
      makeTurnResponse('c-persist', 'Remember this thread', 'Persisted reply across tabs', 1)
    );
    getConversationRequest.mockResolvedValueOnce({
      id: 'c-persist',
      conversationId: 'CV-2026-000099',
      title: 'Remember this thread',
      messageCount: 2,
      messages: [
        {
          id: 'u-1',
          role: 'user',
          content: 'Remember this thread',
          createdAt: new Date().toISOString(),
        },
        {
          id: 'a-1',
          role: 'assistant',
          content: 'Persisted reply across tabs',
          intent: 'general_financial_question',
          evidenceStatus: 'general_explanation',
          validationStatus: 'validated',
          citations: [],
          suggestedFollowUps: [],
          createdAt: new Date().toISOString(),
        },
      ],
    });

    const { unmount } = render(
      <MemoryRouter>
        <AssistantPage />
      </MemoryRouter>
    );

    const textarea = await screen.findByPlaceholderText(/ask about uploaded loan policies/i);
    await user.type(textarea, 'Remember this thread');
    await user.click(screen.getByRole('button', { name: /^send$/i }));
    await waitFor(() => {
      expect(screen.getByText('Persisted reply across tabs')).toBeInTheDocument();
    });
    expect(window.sessionStorage.getItem('finrisk_assistant_active_conv_u1')).toBe('c-persist');

    // Simulate navigating away to another tab and coming back
    unmount();
    render(
      <MemoryRouter>
        <AssistantPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(getConversationRequest).toHaveBeenCalledWith('c-persist');
      expect(screen.getByText('Persisted reply across tabs')).toBeInTheDocument();
    });

    // Clicking New Chat explicitly clears the saved active conversation
    await user.click(screen.getByRole('button', { name: /new chat/i }));
    expect(window.sessionStorage.getItem('finrisk_assistant_active_conv_u1')).toBeNull();
  });
});

describe('ReportsPage (unit tests with mocked network boundaries)', () => {
  it('generates an assessment PDF report and triggers a sanitized CSV export', async () => {
    const user = userEvent.setup();
    listReportsRequest.mockResolvedValueOnce({ reports: [] });
    listAssessmentsRequest.mockResolvedValueOnce({
      assessments: [
        {
          id: 'a1',
          applicationId: 'FR-2026-000001',
          assessmentNumber: 1,
          riskLabel: 'high_risk',
          defaultProbability: 0.3125,
        },
      ],
    });
    listApplicationsRequest.mockResolvedValueOnce({
      applications: [
        {
          id: 'app1',
          applicationId: 'FR-2026-000001',
          loan: { requestedLoanAmount: 25000, loanPurpose: 'home' },
        },
      ],
    });
    generateRiskAssessmentReportRequest.mockResolvedValueOnce({
      id: 'rep1',
      reportId: 'RP-2026-000001',
      reportType: 'risk_assessment_pdf',
      title: 'Risk Assessment Report — FR-2026-000001 (#1)',
      applicationId: 'FR-2026-000001',
      filename: 'RP-2026-000001.pdf',
      sizeBytes: 4096,
      metadata: {},
      createdAt: new Date().toISOString(),
    });
    exportCsvRequest.mockResolvedValueOnce({
      filename: 'finrisk_risk_assessments_2026-12-20.csv',
      rowCount: 1,
    });

    render(
      <MemoryRouter>
        <ReportsPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/no pdf reports generated yet/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /generate assessment pdf/i }));

    await waitFor(() => {
      expect(screen.getByText('RP-2026-000001')).toBeInTheDocument();
    });

    const csvButtons = screen.getAllByRole('button', { name: /export csv/i });
    await user.click(csvButtons[0]);

    await waitFor(() => {
      expect(exportCsvRequest).toHaveBeenCalledWith('assessments');
      expect(screen.getByText(/exported 1 sanitized row/i)).toBeInTheDocument();
    });
  });

  it('shows honest error state when reports endpoint fails', async () => {
    listReportsRequest.mockRejectedValueOnce({
      response: { data: { error: { message: 'Reports service temporarily unavailable.' } } },
    });
    listAssessmentsRequest.mockResolvedValueOnce({ assessments: [] });
    listApplicationsRequest.mockResolvedValueOnce({ applications: [] });

    render(
      <MemoryRouter>
        <ReportsPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/reports service temporarily unavailable/i)).toBeInTheDocument();
    });
  });
});
