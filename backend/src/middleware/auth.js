import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { clearAuthCookie, verifyAuthToken } from '../utils/jwt.js';

/**
 * Verifies the HTTP-only JWT cookie and attaches the live MongoDB user document to req.user.
 */
export const authenticate = asyncHandler(async (req, res, next) => {
  const token = req.cookies?.[env.jwtCookieName];

  if (!token || typeof token !== 'string') {
    throw new ApiError(401, 'Authentication required. Please sign in.');
  }

  let payload;
  try {
    payload = verifyAuthToken(token);
  } catch (error) {
    clearAuthCookie(res);
    if (error instanceof jwt.TokenExpiredError) {
      throw new ApiError(401, 'Session expired. Please sign in again.');
    }
    throw new ApiError(401, 'Invalid authentication token.');
  }

  if (!payload?.sub) {
    clearAuthCookie(res);
    throw new ApiError(401, 'Invalid authentication token.');
  }

  const user = await User.findById(payload.sub);

  if (!user) {
    clearAuthCookie(res);
    throw new ApiError(401, 'Account not found. Please sign in again.');
  }

  if (!user.isActive) {
    clearAuthCookie(res);
    throw new ApiError(403, 'Account is inactive. Contact an administrator.');
  }

  req.user = user;
  next();
});

/**
 * Restricts route access to users holding one of the permitted roles.
 */
export const authorize = (...allowedRoles) => (req, _res, next) => {
  if (!req.user) {
    return next(new ApiError(401, 'Authentication required. Please sign in.'));
  }

  if (!allowedRoles.includes(req.user.role)) {
    return next(new ApiError(403, 'You do not have permission to perform this action.'));
  }

  return next();
};
