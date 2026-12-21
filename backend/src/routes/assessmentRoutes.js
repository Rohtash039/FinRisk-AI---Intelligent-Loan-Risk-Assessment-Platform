import { Router } from 'express';
import {
  getById,
  getExplanation,
  getGlobalExplainability,
  list,
} from '../controllers/assessmentController.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();

router.use(authenticate);

// Global route must be registered BEFORE /:id
router.get('/explainability/global', getGlobalExplainability);
router.get('/', list);
router.get('/:id', getById);
router.get('/:id/explanation', getExplanation);

export default router;
