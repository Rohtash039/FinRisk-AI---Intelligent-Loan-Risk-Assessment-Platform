import { env } from '../config/env.js';

const SENSITIVE_KEY_PATTERN =
  /(password|secret|token|apikey|api_key|authorization|cookie|mongouri|mongodb_uri|jwt|creditscore|ssn|phone|email)/i;

const REDACTED_PATTERNS = [
  /AIza[0-9A-Za-z_\-]{20,}/g,
  /Bearer\s+[A-Za-z0-9._\-]{16,}/gi,
  /mongodb(\+srv)?:\/\/[^\s"']+/gi,
];

const scrubString = (str) => {
  let out = str;
  for (const regex of REDACTED_PATTERNS) {
    out = out.replace(regex, '[REDACTED]');
  }
  return out;
};

export const sanitizeLogMeta = (obj, depth = 0) => {
  if (obj === null || obj === undefined || depth > 4) return obj;
  if (typeof obj === 'string') return scrubString(obj);
  if (typeof obj === 'number' || typeof obj === 'boolean') return obj;
  if (Array.isArray(obj)) return obj.slice(0, 20).map((item) => sanitizeLogMeta(item, depth + 1));
  if (typeof obj === 'object') {
    const clean = {};
    for (const [key, val] of Object.entries(obj)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        clean[key] = '[REDACTED]';
      } else {
        clean[key] = sanitizeLogMeta(val, depth + 1);
      }
    }
    return clean;
  }
  return String(obj);
};

const emit = (level, message, meta = {}) => {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    service: 'finrisk-backend',
    environment: env.nodeEnv,
    message: scrubString(String(message)),
    ...sanitizeLogMeta(meta),
  };
  const line = JSON.stringify(entry);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
};

export const logger = Object.freeze({
  info: (message, meta) => emit('info', message, meta),
  warn: (message, meta) => emit('warn', message, meta),
  error: (message, meta) => emit('error', message, meta),
});
