import { apiClient, API_BASE_URL } from './apiClient';

export const DOCUMENT_CATEGORY_OPTIONS = [
  { value: 'loan_policy', label: 'Loan Policy' },
  { value: 'institution_guideline', label: 'Institution Guideline' },
  { value: 'rbi_circular', label: 'RBI Circular' },
  { value: 'credit_risk_policy', label: 'Credit Risk Policy' },
  { value: 'financial_report', label: 'Financial Report' },
  { value: 'other', label: 'Other' },
];

export const CATEGORY_LABELS = Object.fromEntries(
  DOCUMENT_CATEGORY_OPTIONS.map((opt) => [opt.value, opt.label])
);

export const getKnowledgeStatusRequest = async () => {
  const response = await apiClient.get('/knowledge/status');
  return response.data?.data;
};

export const uploadKnowledgeDocumentRequest = async ({
  file,
  title,
  category,
  onUploadProgress,
}) => {
  const formData = new FormData();
  formData.append('file', file);
  if (title?.trim()) formData.append('title', title.trim());
  if (category) formData.append('category', category);

  const response = await apiClient.post('/knowledge/documents', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 120000,
    onUploadProgress,
  });
  return response.data;
};

export const listKnowledgeDocumentsRequest = async (params = {}) => {
  const response = await apiClient.get('/knowledge/documents', { params });
  return response.data?.data;
};

export const reprocessKnowledgeDocumentRequest = async (id) => {
  const response = await apiClient.post(
    `/knowledge/documents/${id}/reprocess`,
    {},
    { timeout: 120000 }
  );
  return response.data;
};

export const deleteKnowledgeDocumentRequest = async (id) => {
  const response = await apiClient.delete(`/knowledge/documents/${id}`);
  return response.data?.data?.deleted;
};

export const getDocumentDownloadUrl = (id) =>
  `${API_BASE_URL}/knowledge/documents/${id}/download`;

export const searchKnowledgeBaseRequest = async ({ query, topK = 5, documentId = '' }) => {
  const body = { query, topK };
  if (documentId) body.documentId = documentId;
  const response = await apiClient.post('/knowledge/search', body, { timeout: 25000 });
  return response.data?.data;
};
