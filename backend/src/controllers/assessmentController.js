import {
  createAssessmentForApplication,
  getApplicationAssessmentHistory,
  getAssessmentById,
  getAssessmentExplanation,
  getGlobalModelExplainability,
  listAssessments,
} from '../services/riskAssessmentService.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const createForApplication = asyncHandler(async (req, res) => {
  const assessment = await createAssessmentForApplication({
    applicationObjectId: req.params.id,
    user: req.user,
  });

  res.status(201).json({
    success: true,
    message: 'Risk assessment generated successfully.',
    data: { assessment },
  });
});

export const list = asyncHandler(async (req, res) => {
  const result = await listAssessments({
    query: req.query,
    user: req.user,
  });

  res.status(200).json({
    success: true,
    data: result,
  });
});

export const getById = asyncHandler(async (req, res) => {
  const assessment = await getAssessmentById({
    id: req.params.id,
    user: req.user,
  });

  res.status(200).json({
    success: true,
    data: { assessment },
  });
});

export const getHistoryForApplication = asyncHandler(async (req, res) => {
  const result = await getApplicationAssessmentHistory({
    applicationObjectId: req.params.id,
    query: req.query,
    user: req.user,
  });

  res.status(200).json({
    success: true,
    data: result,
  });
});

export const getExplanation = asyncHandler(async (req, res) => {
  const result = await getAssessmentExplanation({
    id: req.params.id,
    user: req.user,
  });

  res.status(200).json({
    success: true,
    data: result,
  });
});

export const getGlobalExplainability = asyncHandler(async (_req, res) => {
  const result = await getGlobalModelExplainability();

  res.status(200).json({
    success: true,
    data: result,
  });
});
