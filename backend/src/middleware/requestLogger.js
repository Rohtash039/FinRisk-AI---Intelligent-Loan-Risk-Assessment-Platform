import crypto from 'node:crypto';
import { logger } from '../utils/logger.js';

const REQUEST_ID_HEADER = 'X-Request-ID';
const SAFE_REQUEST_ID_REGEX = /^[a-zA-Z0-9._\-]{4,80}$/;

export const requestLogger = (req, res, next) => {
  const incoming = req.get(REQUEST_ID_HEADER);
  const requestId =
    incoming && SAFE_REQUEST_ID_REGEX.test(incoming.trim())
      ? incoming.trim()
      : crypto.randomUUID();

  req.requestId = requestId;
  res.setHeader(REQUEST_ID_HEADER, requestId);

  const startedAt = Date.now();

  res.on('finish', () => {
    const durationMs = Date.now() - startedAt;
    // Strip query string values from logs to avoid accidentally logging search PII
    const safePath = String(req.originalUrl || req.url || '').split('?')[0];
    logger.info('http_request', {
      requestId,
      method: req.method,
      path: safePath,
      statusCode: res.statusCode,
      durationMs,
    });
  });

  next();
};
