import { GoogleGenAI } from '@google/genai';
import { env, isGeminiConfigured, validateGeminiEnv } from '../../config/env.js';
import { ApiError } from '../../utils/ApiError.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const extractRetryDelayMs = (error) => {
  const msg = String(error?.message || '');
  const retryMatch = msg.match(/retry(?:Delay["']?\s*[:=]\s*["']?| in\s+)(\d+(?:\.\d+)?)s/i);
  if (retryMatch) {
    const seconds = Number.parseFloat(retryMatch[1]);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(Math.ceil(seconds * 1000) + 500, 65000);
    }
  }
  return null;
};

const extractHttpStatus = (error) => {
  const status = error?.status ?? error?.statusCode ?? error?.response?.status;
  if (typeof status === 'number') return status;
  const match = String(error?.message || '').match(/\b(400|401|403|404|408|429|500|502|503|504)\b/);
  return match ? Number.parseInt(match[1], 10) : null;
};

const isPermanentError = (error) => {
  if (error instanceof ApiError && [400, 401, 403, 422, 502].includes(error.statusCode)) {
    return true;
  }
  const status = extractHttpStatus(error);
  if (status && [400, 401, 403, 404, 422].includes(status)) {
    return true;
  }
  const msg = String(error?.message || '').toLowerCase();
  if (msg.includes('api key') || msg.includes('invalid argument') || msg.includes('permission denied')) {
    return true;
  }
  return false;
};

const withTimeout = (promise, timeoutMs, label) => {
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new ApiError(504, `${label} timed out after ${timeoutMs}ms.`));
    }, timeoutMs);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
};

export const validateEmbeddingVector = (values, expectedDimension) => {
  if (!Array.isArray(values) || values.length === 0) {
    throw new ApiError(502, 'Gemini embedding response contained an empty vector.');
  }
  if (values.length !== expectedDimension) {
    throw new ApiError(
      502,
      `Embedding dimension mismatch: expected ${expectedDimension}, received ${values.length}.`
    );
  }
  if (!values.every((v) => typeof v === 'number' && Number.isFinite(v))) {
    throw new ApiError(502, 'Gemini embedding response contained non-finite numeric values.');
  }
  return values;
};

const normalizeGeminiError = (error) => {
  if (error instanceof ApiError) return error;

  const status = extractHttpStatus(error);
  const raw = String(error?.message || '').toLowerCase();

  if (status === 401 || status === 403 || raw.includes('api key not valid') || raw.includes('api_key_invalid')) {
    return new ApiError(502, 'Gemini API authentication failed. Verify GEMINI_API_KEY in backend/.env.');
  }
  if (status === 429 || raw.includes('quota') || raw.includes('rate limit') || raw.includes('resource_exhausted')) {
    return new ApiError(429, 'Gemini embedding rate limit or quota exceeded. Please retry shortly.');
  }
  if (status === 400 || raw.includes('invalid argument')) {
    return new ApiError(400, 'Gemini embedding API rejected the request input or configuration.');
  }
  if (status === 504 || raw.includes('timeout')) {
    return new ApiError(504, 'Gemini embedding API request timed out.');
  }
  return new ApiError(503, 'Gemini embedding service is temporarily unavailable.');
};

/**
 * Generates a real embedding vector via the official @google/genai SDK.
 * Supports dependency injection (`client`) exclusively for automated unit testing.
 */
export const createEmbeddingService = (options = {}) => {
  const model = options.model || env.geminiEmbeddingModel;
  const dimension = options.dimension || env.geminiEmbeddingDimension;
  const timeoutMs = options.timeoutMs ?? env.geminiEmbeddingTimeoutMs;
  const maxRetries = options.maxRetries ?? env.geminiEmbeddingMaxRetries;
  const concurrency = options.concurrency ?? env.geminiEmbeddingConcurrency;
  const batchSize = options.batchSize ?? 25;
  const retryBaseDelayMs = options.retryBaseDelayMs ?? 350;

  let injectedClient = options.client || null;

  const getClient = () => {
    if (injectedClient) return injectedClient;
    validateGeminiEnv();
    injectedClient = new GoogleGenAI({ apiKey: env.geminiApiKey });
    return injectedClient;
  };

  const embedSingleText = async ({ text, taskType, title = undefined }) => {
    if (!text || typeof text !== 'string' || !text.trim()) {
      throw new ApiError(400, 'Cannot generate embedding for empty text.');
    }

    const client = getClient();
    const config = {
      outputDimensionality: dimension,
      taskType,
      ...(taskType === 'RETRIEVAL_DOCUMENT' && title ? { title } : {}),
    };

    let lastError = null;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        const response = await withTimeout(
          client.models.embedContent({
            model,
            contents: text,
            config,
          }),
          timeoutMs,
          'Gemini embedding request'
        );

        const values = response?.embeddings?.[0]?.values ?? response?.embedding?.values;
        return validateEmbeddingVector(values, dimension);
      } catch (error) {
        lastError = error;

        if (isPermanentError(error) || attempt === maxRetries) {
          throw normalizeGeminiError(error);
        }

        const delayMs = extractRetryDelayMs(error) ?? retryBaseDelayMs * 2 ** attempt;
        await sleep(delayMs);
      }
    }

    throw normalizeGeminiError(lastError);
  };

  /**
   * Generates embeddings for a batch of texts in one API request to stay well under RPM limits.
   * Returns `null` if a caller/test stub only supports single-text responses so the caller can fall back cleanly.
   */
  const embedBatchTexts = async ({ texts, taskType }) => {
    const client = getClient();
    const config = {
      outputDimensionality: dimension,
      taskType,
    };

    let lastError = null;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        const response = await withTimeout(
          client.models.embedContent({
            model,
            contents: texts,
            config,
          }),
          Math.max(timeoutMs, 30000),
          'Gemini batch embedding request'
        );

        const embeddings = response?.embeddings;
        if (!Array.isArray(embeddings) || embeddings.length !== texts.length) {
          return null;
        }
        return embeddings.map((item) => validateEmbeddingVector(item?.values, dimension));
      } catch (error) {
        lastError = error;
        if (isPermanentError(error) || attempt === maxRetries) {
          throw normalizeGeminiError(error);
        }
        const delayMs = extractRetryDelayMs(error) ?? retryBaseDelayMs * 2 ** attempt;
        await sleep(delayMs);
      }
    }
    throw normalizeGeminiError(lastError);
  };

  /**
   * Generates embeddings for document chunks using batched requests first (drastically reducing
   * free-tier RPM usage), falling back cleanly to bounded-concurrency single requests when needed.
   */
  const embedDocumentChunks = async (chunks, { documentTitle = undefined } = {}) => {
    if (!Array.isArray(chunks) || chunks.length === 0) {
      return [];
    }

    // Fail fast if GEMINI_API_KEY is missing (when not using injected test client)
    if (!injectedClient && !isGeminiConfigured()) {
      throw new ApiError(
        503,
        'GEMINI_API_KEY is not configured. Set a valid key in backend/.env to generate document embeddings.'
      );
    }

    const results = new Array(chunks.length);
    const effectiveBatchSize = Math.max(1, Math.min(batchSize, 100));

    // Only attempt batch API when there are multiple chunks and no custom injected single-item stub
    if (chunks.length > 1 && !injectedClient) {
      let batchSupported = true;
      for (let offset = 0; offset < chunks.length; offset += effectiveBatchSize) {
        const slice = chunks.slice(offset, offset + effectiveBatchSize);
        const batchVectors = await embedBatchTexts({
          texts: slice.map((c) => c.text),
          taskType: 'RETRIEVAL_DOCUMENT',
        });
        if (!batchVectors) {
          batchSupported = false;
          break;
        }
        for (let i = 0; i < batchVectors.length; i += 1) {
          results[offset + i] = batchVectors[i];
        }
      }
      if (batchSupported) {
        return results;
      }
    }

    let cursor = 0;

    const worker = async () => {
      while (cursor < chunks.length) {
        const index = cursor;
        cursor += 1;
        const chunk = chunks[index];
        const vector = await embedSingleText({
          text: chunk.text,
          taskType: 'RETRIEVAL_DOCUMENT',
          title: chunk.sectionTitle || documentTitle,
        });
        results[index] = vector;
      }
    };

    const workerCount = Math.min(concurrency, chunks.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    return results;
  };

  /**
   * Generates a query embedding optimized for asymmetric retrieval against stored document vectors.
   */
  const embedQuery = async (queryText) => {
    if (!injectedClient && !isGeminiConfigured()) {
      throw new ApiError(
        503,
        'GEMINI_API_KEY is not configured. Set a valid key in backend/.env to run semantic search.'
      );
    }

    return embedSingleText({
      text: queryText.trim(),
      taskType: 'RETRIEVAL_QUERY',
    });
  };

  return {
    model,
    dimension,
    embedDocumentChunks,
    embedQuery,
    embedSingleText,
  };
};

export const defaultEmbeddingService = createEmbeddingService();
