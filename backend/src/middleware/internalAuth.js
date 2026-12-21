import crypto from 'node:crypto';
import { env, isInternalAuthConfigured } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Authenticates service-to-service requests from the Python LangGraph assistant service
 * using a constant-time comparison against INTERNAL_SERVICE_SECRET.
 */
export const requireInternalServiceAuth = (req, _res, next) => {
  if (!isInternalAuthConfigured()) {
    return next(
      new ApiError(
        503,
        'Internal service authentication is not configured. Set INTERNAL_SERVICE_SECRET (32+ chars) in backend/.env.'
      )
    );
  }

  const provided = req.get('X-Internal-Service-Token') || '';
  if (!provided) {
    return next(new ApiError(403, 'Missing internal service authentication token.'));
  }

  const expectedBuf = Buffer.from(env.internalServiceSecret, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');

  if (expectedBuf.length !== providedBuf.length) {
    return next(new ApiError(403, 'Invalid internal service authentication token.'));
  }

  if (!crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    return next(new ApiError(403, 'Invalid internal service authentication token.'));
  }

  return next();
};
