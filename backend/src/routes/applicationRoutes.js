import { Router } from 'express';
import { create, getById, list, remove, update } from '../controllers/applicationController.js';
import {
  createForApplication,
  getHistoryForApplication,
} from '../controllers/assessmentController.js';
import { authenticate } from '../middleware/auth.js';
import { applicationWriteRateLimiter } from '../middleware/rateLimiters.js';

const router = Router();

router.use(authenticate);

router.post('/', applicationWriteRateLimiter, create);
router.get('/', list);
router.get('/:id', getById);
router.patch('/:id', applicationWriteRateLimiter, update);
router.delete('/:id', applicationWriteRateLimiter, remove);
router.post('/:id/assessments', applicationWriteRateLimiter, createForApplication);
router.get('/:id/assessments', getHistoryForApplication);

export default router;
