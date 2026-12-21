import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const envFilePath = path.resolve(__dirname, '../../.env');

dotenv.config({ path: envFilePath });

const parseOrigins = () => {
  const candidates = [];

  if (process.env.FRONTEND_URL) {
    candidates.push(process.env.FRONTEND_URL);
  }

  if (process.env.CORS_ORIGINS) {
    candidates.push(...process.env.CORS_ORIGINS.split(','));
  }

  const normalized = [...new Set(candidates.map((origin) => origin.trim()).filter(Boolean))];
  return normalized.length > 0 ? normalized : ['http://localhost:5173'];
};

const port = Number.parseInt(process.env.PORT ?? '5000', 10);
const mlTimeoutMs = Number.parseInt(process.env.ML_SERVICE_TIMEOUT_MS ?? '10000', 10);
const rawMongoUri = typeof process.env.MONGODB_URI === 'string' ? process.env.MONGODB_URI.trim() : '';
const rawJwtSecret = typeof process.env.JWT_SECRET === 'string' ? process.env.JWT_SECRET.trim() : '';

const hasPlaceholder = (value) => /<[^>]+>/.test(value);

const parsePositiveInt = (rawValue, fallback, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) => {
  const parsed = Number.parseInt(String(rawValue ?? ''), 10);
  if (Number.isNaN(parsed) || parsed < min || parsed > max) {
    return fallback;
  }
  return parsed;
};

const rawGeminiApiKey =
  typeof process.env.GEMINI_API_KEY === 'string' ? process.env.GEMINI_API_KEY.trim() : '';
const rawInternalServiceSecret =
  typeof process.env.INTERNAL_SERVICE_SECRET === 'string'
    ? process.env.INTERNAL_SERVICE_SECRET.trim()
    : '';
const rawGoogleClientId =
  typeof process.env.GOOGLE_CLIENT_ID === 'string' ? process.env.GOOGLE_CLIENT_ID.trim() : '';

export const env = Object.freeze({
  nodeEnv: process.env.NODE_ENV || 'development',
  isProduction: process.env.NODE_ENV === 'production',
  isTest: process.env.NODE_ENV === 'test',
  port: Number.isNaN(port) ? 5000 : port,
  apiPrefix: process.env.API_PREFIX || '/api/v1',
  frontendUrl: process.env.FRONTEND_URL?.trim() || 'http://localhost:5173',
  corsOrigins: parseOrigins(),
  mlServiceUrl: process.env.ML_SERVICE_URL?.trim().replace(/\/+$/, '') || 'http://localhost:8000',
  mlServiceTimeoutMs: Number.isNaN(mlTimeoutMs) || mlTimeoutMs < 500 ? 10000 : mlTimeoutMs,
  mongoUri: rawMongoUri,
  mongoDbName: process.env.MONGODB_DB_NAME?.trim() || undefined,
  mongoVectorIndexName:
    process.env.MONGODB_VECTOR_INDEX_NAME?.trim() || 'finrisk_document_chunks_vector_index',
  jwtSecret: rawJwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN?.trim() || '1d',
  jwtCookieName: 'finrisk_auth',
  bcryptSaltRounds: 12,
  googleClientId: rawGoogleClientId,
  // RAG / Gemini Embeddings
  geminiApiKey: rawGeminiApiKey,
  geminiEmbeddingModel: process.env.GEMINI_EMBEDDING_MODEL?.trim() || 'gemini-embedding-001',
  geminiEmbeddingDimension: parsePositiveInt(process.env.GEMINI_EMBEDDING_DIMENSION, 768, {
    min: 64,
    max: 3072,
  }),
  geminiEmbeddingTimeoutMs: parsePositiveInt(process.env.GEMINI_EMBEDDING_TIMEOUT_MS, 15000, {
    min: 500,
    max: 60000,
  }),
  geminiEmbeddingMaxRetries: parsePositiveInt(process.env.GEMINI_EMBEDDING_MAX_RETRIES, 3, {
    min: 0,
    max: 6,
  }),
  geminiEmbeddingConcurrency: parsePositiveInt(process.env.GEMINI_EMBEDDING_CONCURRENCY, 3, {
    min: 1,
    max: 10,
  }),
  ragChunkSize: parsePositiveInt(process.env.RAG_CHUNK_SIZE, 1000, { min: 200, max: 4000 }),
  ragChunkOverlap: parsePositiveInt(process.env.RAG_CHUNK_OVERLAP, 150, { min: 0, max: 1000 }),
  ragTopK: parsePositiveInt(process.env.RAG_TOP_K, 5, { min: 1, max: 20 }),
  ragMaxPdfMb: parsePositiveInt(process.env.RAG_MAX_PDF_MB, 15, { min: 1, max: 50 }),
  ragMaxPdfPages: parsePositiveInt(process.env.RAG_MAX_PDF_PAGES, 150, { min: 1, max: 500 }),
  ragOcrEnabled: process.env.RAG_OCR_ENABLED !== 'false',
  ragMaxOcrPages: parsePositiveInt(process.env.RAG_MAX_OCR_PAGES, 60, { min: 1, max: 200 }),
  ragGridFsBucket: process.env.RAG_GRIDFS_BUCKET?.trim() || 'knowledge_pdfs',
  ragProcessingLeaseMs: parsePositiveInt(process.env.RAG_PROCESSING_LEASE_MS, 10 * 60 * 1000, {
    min: 60 * 1000,
    max: 60 * 60 * 1000,
  }),
  ragRecoveryIntervalMs: parsePositiveInt(process.env.RAG_RECOVERY_INTERVAL_MS, 5 * 60 * 1000, {
    min: 30 * 1000,
    max: 60 * 60 * 1000,
  }),
  ragRecoveryEnabled: process.env.RAG_RECOVERY_ENABLED !== 'false',
  // AI Financial Assistant & LangGraph
  geminiGenerationModel: process.env.GEMINI_GENERATION_MODEL?.trim() || 'gemini-2.5-flash',
  langgraphServiceUrl:
    process.env.LANGGRAPH_SERVICE_URL?.trim().replace(/\/+$/, '') || 'http://localhost:8001',
  langgraphTimeoutMs: parsePositiveInt(process.env.LANGGRAPH_TIMEOUT_MS, 45000, {
    min: 1000,
    max: 120000,
  }),
  internalServiceSecret: rawInternalServiceSecret,
  assistantMaxHistoryMessages: parsePositiveInt(process.env.ASSISTANT_MAX_HISTORY_MESSAGES, 10, {
    min: 2,
    max: 24,
  }),
  serviceName: 'FinRisk AI Backend',
  serviceVersion: '0.1.0',
});

/**
 * Validates required MongoDB environment variables before initiating a connection.
 * Never includes the raw connection string in thrown error messages.
 */
export const validateDatabaseEnv = () => {
  if (!env.mongoUri) {
    throw new Error(
      'Missing required environment variable: MONGODB_URI. Configure it in backend/.env before starting the server.'
    );
  }

  if (hasPlaceholder(env.mongoUri)) {
    throw new Error(
      'Invalid MONGODB_URI: placeholder value detected. Replace placeholders in backend/.env with your actual MongoDB Atlas connection string.'
    );
  }

  if (!env.mongoUri.startsWith('mongodb://') && !env.mongoUri.startsWith('mongodb+srv://')) {
    throw new Error(
      'Invalid MONGODB_URI scheme: expected a URI starting with "mongodb://" or "mongodb+srv://".'
    );
  }
};

/**
 * Validates required JWT authentication environment variables.
 * Never exposes the secret value in thrown error messages.
 */
export const validateAuthEnv = () => {
  if (!env.jwtSecret) {
    throw new Error(
      'Missing required environment variable: JWT_SECRET. Configure a strong random secret in backend/.env.'
    );
  }

  if (hasPlaceholder(env.jwtSecret)) {
    throw new Error(
      'Invalid JWT_SECRET: placeholder value detected. Generate a strong random secret for backend/.env.'
    );
  }

  if (env.jwtSecret.length < 32) {
    throw new Error(
      'Invalid JWT_SECRET: secret must be at least 32 characters long.'
    );
  }
};

export const isGeminiConfigured = () =>
  Boolean(env.geminiApiKey && !hasPlaceholder(env.geminiApiKey));

export const isGoogleAuthConfigured = () =>
  Boolean(env.googleClientId && !hasPlaceholder(env.googleClientId));

export const isInternalAuthConfigured = () =>
  Boolean(
    env.internalServiceSecret &&
      !hasPlaceholder(env.internalServiceSecret) &&
      env.internalServiceSecret.length >= 32
  );

/**
 * Validates required Gemini embedding configuration without exposing any key value.
 */
export const validateGeminiEnv = () => {
  if (!env.geminiApiKey || hasPlaceholder(env.geminiApiKey)) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Set a valid Gemini API key in backend/.env to generate embeddings.'
    );
  }

  if (env.ragChunkOverlap >= env.ragChunkSize) {
    throw new Error('RAG_CHUNK_OVERLAP must be strictly smaller than RAG_CHUNK_SIZE.');
  }
};
