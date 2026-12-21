import { Router } from 'express';
import multer from 'multer';
import { env } from '../config/env.js';
import {
  download,
  getById,
  getStatus,
  list,
  remove,
  reprocess,
  search,
  uploadDocument,
} from '../controllers/knowledgeController.js';
import { authenticate } from '../middleware/auth.js';
import {
  knowledgeSearchRateLimiter,
  knowledgeUploadRateLimiter,
} from '../middleware/rateLimiters.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.ragMaxPdfMb * 1024 * 1024,
    files: 1,
    fields: 10,
  },
});

const router = Router();

router.use(authenticate);

router.get('/status', getStatus);
router.post('/search', knowledgeSearchRateLimiter, search);
router.post('/documents', knowledgeUploadRateLimiter, upload.single('file'), uploadDocument);
router.get('/documents', list);
router.get('/documents/:id', getById);
router.get('/documents/:id/download', download);
router.post('/documents/:id/reprocess', knowledgeUploadRateLimiter, reprocess);
router.delete('/documents/:id', knowledgeUploadRateLimiter, remove);

export default router;
