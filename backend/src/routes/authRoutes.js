import { Router } from 'express';
import {
  googleConfig,
  googleLogin,
  login,
  logout,
  me,
  register,
} from '../controllers/authController.js';
import { authenticate } from '../middleware/auth.js';
import { loginRateLimiter, registerRateLimiter } from '../middleware/rateLimiters.js';

const router = Router();

router.post('/register', registerRateLimiter, register);
router.post('/login', loginRateLimiter, login);
router.get('/google/config', googleConfig);
router.post('/google', loginRateLimiter, googleLogin);
router.post('/logout', logout);
router.get('/me', authenticate, me);

export default router;
