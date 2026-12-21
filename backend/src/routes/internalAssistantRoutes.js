import { Router } from 'express';
import {
  internalAssessmentContext,
  internalRetrieve,
} from '../controllers/internalAssistantController.js';
import { requireInternalServiceAuth } from '../middleware/internalAuth.js';

const router = Router();

router.use(requireInternalServiceAuth);

router.post('/retrieve', internalRetrieve);
router.post('/assessment-context', internalAssessmentContext);

export default router;
