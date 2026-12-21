import { apiClient } from './apiClient';

export const listConversationsRequest = async (params = {}) => {
  const response = await apiClient.get('/assistant/conversations', { params });
  return response.data?.data;
};

export const getConversationRequest = async (id) => {
  const response = await apiClient.get(`/assistant/conversations/${id}`);
  return response.data?.data?.conversation;
};

export const renameConversationRequest = async ({ id, title }) => {
  const response = await apiClient.patch(`/assistant/conversations/${id}`, { title });
  return response.data?.data?.conversation;
};

export const deleteConversationRequest = async (id) => {
  const response = await apiClient.delete(`/assistant/conversations/${id}`);
  return response.data?.data;
};

export const createClientRequestId = () => {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  throw new Error('Secure random UUID generation is not available in this browser.');
};

export const sendAssistantMessageRequest = async ({
  query,
  conversationId = null,
  applicationIdHint = '',
  documentIdFilter = '',
  clientRequestId = null,
}) => {
  const payload = { query };
  if (conversationId) payload.conversationId = conversationId;
  if (applicationIdHint?.trim()) payload.applicationIdHint = applicationIdHint.trim().toUpperCase();
  if (documentIdFilter) payload.documentIdFilter = documentIdFilter;

  const idempotencyKey = clientRequestId || createClientRequestId();

  const response = await apiClient.post('/assistant/chat', payload, {
    timeout: 60000,
    headers: {
      'Idempotency-Key': idempotencyKey,
    },
  });
  return response.data?.data;
};
