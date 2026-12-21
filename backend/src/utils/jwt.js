import jwt from 'jsonwebtoken';
import { env, validateAuthEnv } from '../config/env.js';

const UNIT_MS = {
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
};

/**
 * Converts a JWT duration string (e.g., "15m", "12h", "1d", or numeric seconds)
 * into milliseconds for HTTP-only cookie maxAge alignment.
 */
export const parseDurationToMs = (duration) => {
  if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) {
    return duration * 1000;
  }

  const trimmed = String(duration || '').trim();
  const match = trimmed.match(/^(\d+)([smhd])?$/i);

  if (!match) {
    return 24 * 60 * 60 * 1000; // Fallback: 1 day
  }

  const value = Number.parseInt(match[1], 10);
  const unit = (match[2] || 's').toLowerCase();
  return value * UNIT_MS[unit];
};

export const signAuthToken = (user) => {
  validateAuthEnv();

  return jwt.sign(
    {
      sub: user._id.toString(),
      role: user.role,
    },
    env.jwtSecret,
    {
      expiresIn: env.jwtExpiresIn,
      issuer: 'finrisk-ai-api',
      audience: 'finrisk-ai-client',
    }
  );
};

export const verifyAuthToken = (token) => {
  validateAuthEnv();

  return jwt.verify(token, env.jwtSecret, {
    issuer: 'finrisk-ai-api',
    audience: 'finrisk-ai-client',
  });
};

export const getAuthCookieOptions = () => ({
  httpOnly: true,
  secure: env.isProduction,
  sameSite: 'lax',
  path: '/',
  maxAge: parseDurationToMs(env.jwtExpiresIn),
});

export const setAuthCookie = (res, token) => {
  res.cookie(env.jwtCookieName, token, getAuthCookieOptions());
};

export const clearAuthCookie = (res) => {
  res.clearCookie(env.jwtCookieName, {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: 'lax',
    path: '/',
  });
};
