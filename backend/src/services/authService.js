import { OAuth2Client } from 'google-auth-library';
import { env, isGoogleAuthConfigured } from '../config/env.js';
import { User, USER_ROLES } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { signAuthToken } from '../utils/jwt.js';
import { validateLoginPayload, validateRegisterPayload } from '../utils/validators.js';

let cachedOAuthClient = null;
const getGoogleOAuthClient = () => {
  if (!cachedOAuthClient) {
    cachedOAuthClient = new OAuth2Client(env.googleClientId);
  }
  return cachedOAuthClient;
};

export const getGoogleAuthConfig = () => ({
  enabled: isGoogleAuthConfigured(),
  clientId: isGoogleAuthConfigured() ? env.googleClientId : null,
});

export const registerUser = async (payload) => {
  const { fullName, email, password } = validateRegisterPayload(payload);

  const existing = await User.findOne({ email }).select('_id').lean();
  if (existing) {
    throw new ApiError(409, 'An account with this email address already exists.');
  }

  // Strictly enforce default analyst role and active status — prevent role escalation
  const user = await User.create({
    fullName,
    email,
    password,
    authProvider: 'local',
    role: USER_ROLES.ANALYST,
    isActive: true,
  });

  const token = signAuthToken(user);

  return {
    user: user.toSafeJSON(),
    token,
  };
};

export const loginUser = async (payload) => {
  const { email, password } = validateLoginPayload(payload);

  const user = await User.findOne({ email }).select('+password');

  // Use an identical error message for unknown emails and wrong passwords
  if (!user) {
    throw new ApiError(401, 'Invalid email or password.');
  }

  const passwordMatches = await user.comparePassword(password);
  if (!passwordMatches) {
    throw new ApiError(401, 'Invalid email or password.');
  }

  if (!user.isActive) {
    throw new ApiError(403, 'Account is inactive. Contact an administrator.');
  }

  const token = signAuthToken(user);

  return {
    user: user.toSafeJSON(),
    token,
  };
};

/**
 * Verifies a Google Identity Services ID token server-side and issues the standard
 * FinRisk AI HTTP-only JWT session cookie. Never trusts client-supplied email or role.
 */
export const authenticateWithGoogle = async ({ credential }, { verifyTokenFn } = {}) => {
  if (!isGoogleAuthConfigured() && !verifyTokenFn) {
    throw new ApiError(
      503,
      'Google Sign-In is not configured. Set GOOGLE_CLIENT_ID in backend/.env to enable OAuth.'
    );
  }

  const rawToken = typeof credential === 'string' ? credential.trim() : '';
  if (!rawToken) {
    throw new ApiError(400, 'Google ID credential token is required.');
  }

  let claims;
  try {
    if (verifyTokenFn) {
      claims = await verifyTokenFn(rawToken);
    } else {
      const client = getGoogleOAuthClient();
      const ticket = await client.verifyIdToken({
        idToken: rawToken,
        audience: env.googleClientId,
      });
      claims = ticket.getPayload();
    }
  } catch {
    throw new ApiError(401, 'Invalid or expired Google sign-in token.');
  }

  const googleSub = typeof claims?.sub === 'string' ? claims.sub.trim() : '';
  const email = typeof claims?.email === 'string' ? claims.email.trim().toLowerCase() : '';
  const emailVerified = Boolean(claims?.email_verified);
  const fullName =
    typeof claims?.name === 'string' && claims.name.trim().length >= 2
      ? claims.name.trim().slice(0, 100)
      : email.split('@')[0]?.slice(0, 100) || 'FinRisk User';

  if (!googleSub || !email || !emailVerified) {
    throw new ApiError(401, 'Google account email must be verified to sign in.');
  }

  let user = await User.findOne({ $or: [{ googleSub }, { email }] }).select('+googleSub');

  if (user) {
    if (!user.isActive) {
      throw new ApiError(403, 'Account is inactive. Contact an administrator.');
    }
    if (!user.googleSub) {
      user.googleSub = googleSub;
      await user.save();
    }
  } else {
    // Strictly enforce default analyst role — never allow privilege escalation via OAuth
    user = await User.create({
      fullName,
      email,
      authProvider: 'google',
      googleSub,
      role: USER_ROLES.ANALYST,
      isActive: true,
    });
  }

  const token = signAuthToken(user);

  return {
    user: user.toSafeJSON(),
    token,
  };
};

export const getCurrentUser = async (userId) => {
  const user = await User.findById(userId);
  if (!user) {
    throw new ApiError(401, 'Account not found. Please sign in again.');
  }
  return user.toSafeJSON();
};
