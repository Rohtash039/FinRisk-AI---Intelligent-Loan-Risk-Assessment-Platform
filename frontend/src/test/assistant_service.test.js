import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/apiClient', () => ({
  apiClient: {
    post: vi.fn(),
    get: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

import { apiClient } from '../services/apiClient';
import {
  createClientRequestId,
  sendAssistantMessageRequest,
} from '../services/assistantService';

describe('assistantService Idempotency-Key header forwarding', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiClient.post.mockResolvedValue({
      data: {
        data: {
          conversation: { id: 'c1' },
          userMessage: { id: 'u1' },
          assistantMessage: { id: 'a1' },
        },
      },
    });
  });

  it('sends the provided clientRequestId in the Idempotency-Key header', async () => {
    const key = createClientRequestId();
    expect(key).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    );

    await sendAssistantMessageRequest({
      query: 'What is max DTI?',
      conversationId: 'c1',
      clientRequestId: key,
    });

    expect(apiClient.post).toHaveBeenCalledTimes(1);
    const [url, payload, config] = apiClient.post.mock.calls[0];
    expect(url).toBe('/assistant/chat');
    expect(payload).toEqual({ query: 'What is max DTI?', conversationId: 'c1' });
    expect(config.headers['Idempotency-Key']).toBe(key);
  });

  it('generates distinct Idempotency-Key headers for rapid independent requests', async () => {
    await Promise.all([
      sendAssistantMessageRequest({ query: 'Question 1' }),
      sendAssistantMessageRequest({ query: 'Question 2' }),
    ]);

    expect(apiClient.post).toHaveBeenCalledTimes(2);
    const key1 = apiClient.post.mock.calls[0][2].headers['Idempotency-Key'];
    const key2 = apiClient.post.mock.calls[1][2].headers['Idempotency-Key'];
    expect(key1).toBeTruthy();
    expect(key2).toBeTruthy();
    expect(key1).not.toBe(key2);
  });
});
