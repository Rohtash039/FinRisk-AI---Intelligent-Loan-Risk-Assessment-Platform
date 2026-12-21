import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

const getBaseUrl = (overrideUrl) =>
  (overrideUrl || env.mlServiceUrl || 'http://localhost:8000').replace(/\/+$/, '');

const getTimeoutMs = (overrideTimeoutMs) => overrideTimeoutMs ?? env.mlServiceTimeoutMs;

const executeMlRequest = async (
  path,
  { method = 'GET', body = null, baseUrl, timeoutMs, requestId } = {}
) => {
  const controller = new AbortController();
  const effectiveTimeout = getTimeoutMs(timeoutMs);
  const timer = setTimeout(() => controller.abort(), effectiveTimeout);

  const url = `${getBaseUrl(baseUrl)}${path}`;

  try {
    const response = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(requestId ? { 'X-Request-ID': requestId } : {}),
      },
      ...(body !== null ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    });

    let data = null;
    try {
      data = await response.json();
    } catch {
      throw new ApiError(502, 'ML service returned a non-JSON response.');
    }

    if (!response.ok) {
      if (response.status === 503) {
        const message =
          data?.detail?.message ||
          data?.detail ||
          'ML model is not loaded or not ready for inference.';
        throw new ApiError(503, typeof message === 'string' ? message : 'ML model is not ready.');
      }
      if (response.status === 422 || response.status === 400) {
        throw new ApiError(400, 'ML service rejected the feature payload as invalid.');
      }
      throw new ApiError(502, `ML service returned HTTP ${response.status}.`);
    }

    return data;
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    if (error?.name === 'AbortError') {
      throw new ApiError(
        504,
        `ML service request timed out after ${effectiveTimeout}ms.`
      );
    }
    throw new ApiError(
      503,
      'ML service is currently unavailable. Please confirm the FastAPI service is running.'
    );
  } finally {
    clearTimeout(timer);
  }
};

const validatePredictionResponse = (data) => {
  const prob = data?.defaultProbability;
  const pred = data?.prediction;
  const threshold = data?.classificationThreshold;

  if (
    !data ||
    typeof prob !== 'number' ||
    !Number.isFinite(prob) ||
    prob < 0 ||
    prob > 1 ||
    (pred !== 0 && pred !== 1) ||
    typeof threshold !== 'number' ||
    !Number.isFinite(threshold) ||
    typeof data.modelName !== 'string' ||
    typeof data.modelVersion !== 'string' ||
    data.modelStatus !== 'ready'
  ) {
    throw new ApiError(502, 'ML service returned an invalid prediction response.');
  }

  return data;
};

const validateLocalExplanationResponse = (data) => {
  if (
    !data ||
    !Array.isArray(data.contributions) ||
    typeof data.baseValue !== 'number' ||
    typeof data.uncalibratedMargin !== 'number' ||
    typeof data.defaultProbability !== 'number' ||
    data.defaultProbability < 0 ||
    data.defaultProbability > 1 ||
    typeof data.modelVersion !== 'string'
  ) {
    throw new ApiError(502, 'ML service returned an invalid SHAP explanation response.');
  }

  return data;
};

export const checkMlReadiness = async (options = {}) => {
  return executeMlRequest('/ready', { method: 'GET', ...options });
};

export const requestPrediction = async (featurePayload, options = {}) => {
  const data = await executeMlRequest('/predict', {
    method: 'POST',
    body: featurePayload,
    ...options,
  });
  return validatePredictionResponse(data);
};

export const requestLocalExplanation = async (featurePayload, options = {}) => {
  const data = await executeMlRequest('/explainability/local', {
    method: 'POST',
    body: featurePayload,
    ...options,
  });
  return validateLocalExplanationResponse(data);
};

export const requestGlobalExplainability = async (options = {}) => {
  const data = await executeMlRequest('/explainability/global', {
    method: 'GET',
    ...options,
  });

  if (!data || !Array.isArray(data.features) || typeof data.modelVersion !== 'string') {
    throw new ApiError(502, 'ML service returned an invalid global explainability response.');
  }

  return data;
};
