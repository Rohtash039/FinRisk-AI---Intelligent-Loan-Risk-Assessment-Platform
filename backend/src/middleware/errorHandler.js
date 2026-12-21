import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { logger } from '../utils/logger.js';

export const errorHandler = (err, req, res, _next) => {
  let statusCode = 500;
  let message = 'Internal server error';
  let details = null;

  if (err instanceof ApiError) {
    statusCode = err.statusCode;
    message = err.message;
    details = err.details;
  } else if (err?.name === 'ValidationError' && err?.errors) {
    statusCode = 400;
    message = 'Validation failed.';
    details = Object.fromEntries(
      Object.entries(err.errors).map(([field, fieldError]) => [field, fieldError.message])
    );
  } else if (err?.code === 11000) {
    statusCode = 409;
    message = 'A record with that unique value already exists.';
  } else if (err?.name === 'CastError') {
    statusCode = 400;
    message = 'Invalid resource identifier.';
  } else if (err?.type === 'entity.parse.failed') {
    statusCode = 400;
    message = 'Malformed JSON request body.';
  } else if (err?.name === 'MulterError') {
    statusCode = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    message =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'Uploaded PDF exceeds maximum allowed file size.'
        : 'Invalid file upload request.';
  }

  if (statusCode >= 500) {
    logger.error('http_error', {
      requestId: req?.requestId || null,
      method: req?.method,
      path: String(req?.originalUrl || '').split('?')[0],
      statusCode,
      errorName: err?.name || 'Error',
      errorMessage: err?.message || '',
    });
  }

  const payload = {
    success: false,
    error: {
      message,
      statusCode,
      ...(req?.requestId ? { requestId: req.requestId } : {}),
      ...(details ? { details } : {}),
    },
  };

  if (!env.isProduction && statusCode >= 500 && err?.stack) {
    payload.error.stack = err.stack;
  }

  res.status(statusCode).json(payload);
};
