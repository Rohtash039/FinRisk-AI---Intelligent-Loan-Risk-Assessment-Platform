import { Router } from 'express';
import { overview } from '../controllers/dashboardController.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();

router.use(authenticate);
router.get('/overview', overview);

export default router;
