import { Router } from 'express';
import healthRoutes from './healthRoutes.js';
import authRoutes from './authRoutes.js';
import userRoutes from './userRoutes.js';
import applicationRoutes from './applicationRoutes.js';
import dashboardRoutes from './dashboardRoutes.js';
import assessmentRoutes from './assessmentRoutes.js';
import knowledgeRoutes from './knowledgeRoutes.js';
import assistantRoutes from './assistantRoutes.js';
import internalAssistantRoutes from './internalAssistantRoutes.js';
import reportRoutes from './reportRoutes.js';

const router = Router();

router.use('/health', healthRoutes);
router.use('/auth', authRoutes);
router.use('/users', userRoutes);
router.use('/applications', applicationRoutes);
router.use('/dashboard', dashboardRoutes);
router.use('/assessments', assessmentRoutes);
router.use('/knowledge', knowledgeRoutes);
router.use('/assistant', assistantRoutes);
router.use('/internal/assistant', internalAssistantRoutes);
router.use('/reports', reportRoutes);

export default router;
