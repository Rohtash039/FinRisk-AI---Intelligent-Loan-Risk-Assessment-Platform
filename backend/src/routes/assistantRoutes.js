import { Router } from 'express';
import { chat, getById, list, remove, rename } from '../controllers/assistantController.js';
import { authenticate } from '../middleware/auth.js';
import { assistantChatRateLimiter } from '../middleware/rateLimiters.js';

const router = Router();

router.use(authenticate);

router.post('/chat', assistantChatRateLimiter, chat);
router.get('/conversations', list);
router.get('/conversations/:id', getById);
router.patch('/conversations/:id', rename);
router.delete('/conversations/:id', remove);

export default router;
