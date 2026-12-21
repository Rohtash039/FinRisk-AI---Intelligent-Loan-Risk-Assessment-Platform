import { Router } from 'express';
import { checkHealth, checkLive, checkReady } from '../controllers/healthController.js';

const router = Router();

router.get('/', checkHealth);
router.get('/live', checkLive);
router.get('/ready', checkReady);

export default router;
