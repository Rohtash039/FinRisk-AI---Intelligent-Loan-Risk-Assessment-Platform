import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u1', fullName: 'Ada Analyst', email: 'ada@finrisk.test', role: 'analyst' },
    isAuthenticated: true,
    loading: false,
  }),
}));

vi.mock('../services/dashboardService', () => ({
  getDashboardOverviewRequest: vi.fn(),
}));

vi.mock('../services/knowledgeService', () => ({
  DOCUMENT_CATEGORY_OPTIONS: [{ value: 'loan_policy', label: 'Loan Policy' }],
  CATEGORY_LABELS: { loan_policy: 'Loan Policy' },
  getKnowledgeStatusRequest: vi.fn(),
  listKnowledgeDocumentsRequest: vi.fn(),
  uploadKnowledgeDocumentRequest: vi.fn(),
  reprocessKnowledgeDocumentRequest: vi.fn(),
  deleteKnowledgeDocumentRequest: vi.fn(),
  getDocumentDownloadUrl: (id) => `/api/v1/knowledge/documents/${id}/download`,
  searchKnowledgeBaseRequest: vi.fn(),
}));

import { LoanApplicationForm } from '../components/applications/LoanApplicationForm';
import { KnowledgeBasePage } from '../pages/KnowledgeBasePage';
import { OverviewPage } from '../pages/OverviewPage';
import { getDashboardOverviewRequest } from '../services/dashboardService';
import {
  getKnowledgeStatusRequest,
  listKnowledgeDocumentsRequest,
  searchKnowledgeBaseRequest,
} from '../services/knowledgeService';

describe('Dashboard, Loan Form & Knowledge Base (unit tests)', () => {
  it('validates required fields on LoanApplicationForm before submission', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(
      <MemoryRouter>
        <LoanApplicationForm onSubmit={onSubmit} onCancel={vi.fn()} />
      </MemoryRouter>
    );

    await user.click(screen.getByRole('button', { name: /create|submit|save/i }));
    await waitFor(() => {
      expect(onSubmit).not.toHaveBeenCalled();
    });
  });

  it('renders live OverviewPage empty/zero metrics cleanly without fake predictions or phase jargon', async () => {
    getDashboardOverviewRequest.mockResolvedValueOnce({
      totalApplications: 0,
      draftApplications: 0,
      pendingApplications: 0,
      completedApplications: 0,
      withdrawnApplications: 0,
      highRiskApplications: null,
      highRiskState: { available: false, reason: 'No risk assessments have been generated yet.' },
      totalRequestedLoanAmount: 0,
      averageRequestedLoanAmount: 0,
      recentApplications: [],
      applicationStatusDistribution: [],
      monthlyApplicationTrends: [],
    });

    render(
      <MemoryRouter>
        <OverviewPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/dashboard|overview/i)).toBeInTheDocument();
      expect(screen.getByText(/no application activity in this period/i)).toBeInTheDocument();
      expect(screen.getByText(/no pipeline status breakdown available yet/i)).toBeInTheDocument();
      expect(screen.queryByText(/phases 3–4/i)).not.toBeInTheDocument();
      expect(screen.getAllByText(/xgboost v1\.0\.0/i).length).toBeGreaterThanOrEqual(1);
    });
  });

  it('handles single-application sparse data gracefully with non-redundant metrics and time-range switch', async () => {
    const user = userEvent.setup();
    getDashboardOverviewRequest
      .mockResolvedValueOnce({
        totalApplications: 1,
        draftApplications: 0,
        pendingApplications: 1,
        completedApplications: 0,
        withdrawnApplications: 0,
        highRiskApplications: 1,
        highRiskState: {
          available: true,
          assessedCount: 1,
          reason: 'Calculated from latest XGBoost assessments across 1 application(s).',
        },
        totalRequestedLoanAmount: 50000,
        averageRequestedLoanAmount: 50000,
        recentApplications: [
          {
            id: 'app1',
            applicationId: 'FR-2026-000001',
            applicantName: 'Single Applicant',
            loanPurpose: 'business',
            employmentType: 'salaried',
            requestedLoanAmount: 50000,
            status: 'pending_review',
            createdAt: new Date().toISOString(),
          },
        ],
        applicationStatusDistribution: [
          { status: 'pending_review', label: 'Pending Review', count: 1, percentage: 100 },
        ],
        monthlyApplicationTrends: [
          { month: '2026-07', label: "Jul '26", totalCount: 0, pendingCount: 0, completedCount: 0, draftCount: 0, totalAmount: 0 },
          { month: '2026-08', label: "Aug '26", totalCount: 0, pendingCount: 0, completedCount: 0, draftCount: 0, totalAmount: 0 },
          { month: '2026-09', label: "Sep '26", totalCount: 0, pendingCount: 0, completedCount: 0, draftCount: 0, totalAmount: 0 },
          { month: '2026-10', label: "Oct '26", totalCount: 0, pendingCount: 0, completedCount: 0, draftCount: 0, totalAmount: 0 },
          { month: '2026-11', label: "Nov '26", totalCount: 0, pendingCount: 0, completedCount: 0, draftCount: 0, totalAmount: 0 },
          { month: '2026-12', label: "Dec '26", totalCount: 1, pendingCount: 1, completedCount: 0, draftCount: 0, totalAmount: 50000 },
        ],
      })
      .mockResolvedValueOnce({
        totalApplications: 1,
        draftApplications: 0,
        pendingApplications: 1,
        completedApplications: 0,
        withdrawnApplications: 0,
        highRiskApplications: 1,
        highRiskState: { available: true, assessedCount: 1, reason: '1 assessed' },
        totalRequestedLoanAmount: 50000,
        averageRequestedLoanAmount: 50000,
        recentApplications: [],
        applicationStatusDistribution: [],
        monthlyApplicationTrends: [],
      });

    render(
      <MemoryRouter>
        <OverviewPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/single active month/i)).toBeInTheDocument();
      expect(screen.getByText(/1 of 6/i)).toBeInTheDocument();
      expect(screen.getByText(/Dec '26 · \$50\.0K/i)).toBeInTheDocument();
      expect(screen.getByText(/1 assessed/i)).toBeInTheDocument();
      expect(screen.getByText(/Single Applicant/i)).toBeInTheDocument();
      expect(screen.queryByText(/phases 3–4/i)).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: '30D' }));
    await waitFor(() => {
      expect(getDashboardOverviewRequest).toHaveBeenCalledWith('30d');
    });
  });

  it('renders KnowledgeBasePage search results with source document and page citations', async () => {
    const user = userEvent.setup();
    getKnowledgeStatusRequest.mockResolvedValueOnce({
      geminiConfigured: true,
      embeddingModel: 'gemini-embedding-001',
      embeddingDimension: 768,
      vectorIndex: { exists: true, queryable: true, status: 'READY' },
      chunkConfig: { chunkSize: 1000, chunkOverlap: 150, defaultTopK: 5 },
      limits: { maxPdfMb: 15, maxPdfPages: 150 },
    });
    listKnowledgeDocumentsRequest.mockResolvedValueOnce({
      documents: [],
      pagination: { totalRecords: 0, currentPage: 1, totalPages: 1, limit: 10 },
    });
    searchKnowledgeBaseRequest.mockResolvedValueOnce({
      query: 'DTI policy',
      topK: 5,
      embeddingModel: 'gemini-embedding-001',
      embeddingDimension: 768,
      indexName: 'finrisk_document_chunks_vector_index',
      results: [
        {
          chunkId: 'KD-2026-000001_c0',
          documentId: 'KD-2026-000001',
          documentTitle: 'RBI Lending Guideline',
          sourceFilename: 'rbi_guideline.pdf',
          pageStart: 3,
          pageEnd: 3,
          sectionTitle: 'DTI Caps',
          text: 'Debt-to-income cap is 45 percent.',
          score: 0.8921,
        },
      ],
    });

    render(
      <MemoryRouter>
        <KnowledgeBasePage />
      </MemoryRouter>
    );

    const searchInput = await screen.findByPlaceholderText(/ask|search|query/i);
    await user.type(searchInput, 'DTI policy');
    await user.click(screen.getByRole('button', { name: /search/i }));

    await waitFor(() => {
      expect(screen.getByText(/RBI Lending Guideline/i)).toBeInTheDocument();
      expect(screen.getByText(/Debt-to-income cap is 45 percent/i)).toBeInTheDocument();
    });
  });
});
