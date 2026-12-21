import {
  authenticateWithGoogle,
  getCurrentUser,
  getGoogleAuthConfig,
  loginUser,
  registerUser,
} from '../services/authService.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { clearAuthCookie, setAuthCookie } from '../utils/jwt.js';

export const register = asyncHandler(async (req, res) => {
  const { user, token } = await registerUser(req.body);
  setAuthCookie(res, token);

  res.status(201).json({
    success: true,
    message: 'Account created successfully.',
    data: { user },
  });
});

export const login = asyncHandler(async (req, res) => {
  const { user, token } = await loginUser(req.body);
  setAuthCookie(res, token);

  res.status(200).json({
    success: true,
    message: 'Signed in successfully.',
    data: { user },
  });
});

export const googleConfig = (_req, res) => {
  res.status(200).json({
    success: true,
    data: getGoogleAuthConfig(),
  });
};

export const googleLogin = asyncHandler(async (req, res) => {
  const { user, token } = await authenticateWithGoogle({ credential: req.body?.credential });
  setAuthCookie(res, token);

  res.status(200).json({
    success: true,
    message: 'Signed in with Google successfully.',
    data: { user },
  });
});

export const logout = (_req, res) => {
  clearAuthCookie(res);
  res.status(200).json({
    success: true,
    message: 'Signed out successfully.',
  });
};

export const me = asyncHandler(async (req, res) => {
  const user = await getCurrentUser(req.user._id);
  res.status(200).json({
    success: true,
    data: { user },
  });
});
