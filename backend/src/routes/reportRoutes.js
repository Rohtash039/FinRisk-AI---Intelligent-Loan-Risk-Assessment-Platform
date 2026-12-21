import { Router } from 'express';
import {
  createAssessmentReport,
  createCreditMemo,
  download,
  exportApplications,
  exportAssessments,
  exportPortfolio,
  getById,
  list,
  remove,
} from '../controllers/reportController.js';
import { authenticate } from '../middleware/auth.js';
import { reportRateLimiter } from '../middleware/rateLimiters.js';

const router = Router();

router.use(authenticate);

// CSV exports (must appear before /:id)
router.get('/exports/assessments.csv', reportRateLimiter, exportAssessments);
router.get('/exports/applications.csv', reportRateLimiter, exportApplications);
router.get('/exports/portfolio.csv', reportRateLimiter, exportPortfolio);

// PDF generation & management
router.post('/risk-assessment', reportRateLimiter, createAssessmentReport);
router.post('/credit-memo', reportRateLimiter, createCreditMemo);
router.get('/', list);
router.get('/:id', getById);
router.get('/:id/download', download);
router.delete('/:id', reportRateLimiter, remove);

export default router;
