import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';

export const loginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.isTest ? 100 : 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: {
    success: false,
    error: {
      message: 'Too many failed sign-in attempts. Please wait 15 minutes and try again.',
      statusCode: 429,
    },
  },
});

export const registerRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: env.isTest ? 100 : 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      message: 'Too many registration requests from this network. Please try again later.',
      statusCode: 429,
    },
  },
});

export const applicationWriteRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.isTest ? 200 : 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      message: 'Too many application modification requests. Please try again shortly.',
      statusCode: 429,
    },
  },
});

export const knowledgeUploadRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.isTest ? 100 : 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      message: 'Too many document upload requests. Please try again shortly.',
      statusCode: 429,
    },
  },
});

export const knowledgeSearchRateLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: env.isTest ? 200 : 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      message: 'Too many semantic search requests. Please wait a moment and try again.',
      statusCode: 429,
    },
  },
});

export const assistantChatRateLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: env.isTest ? 200 : 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      message: 'Too many assistant chat requests. Please wait a moment and try again.',
      statusCode: 429,
    },
  },
});

export const reportRateLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: env.isTest ? 200 : 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      message: 'Too many report generation or export requests. Please wait a moment and try again.',
      statusCode: 429,
    },
  },
});
