import {
  createApplication,
  getApplicationById,
  listApplications,
  softDeleteApplication,
  updateApplication,
} from '../services/applicationService.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const create = asyncHandler(async (req, res) => {
  const application = await createApplication({
    payload: req.body,
    user: req.user,
  });

  res.status(201).json({
    success: true,
    message: 'Loan application created successfully.',
    data: { application },
  });
});

export const list = asyncHandler(async (req, res) => {
  const result = await listApplications({
    query: req.query,
    user: req.user,
  });

  res.status(200).json({
    success: true,
    data: result,
  });
});

export const getById = asyncHandler(async (req, res) => {
  const application = await getApplicationById({
    id: req.params.id,
    user: req.user,
  });

  res.status(200).json({
    success: true,
    data: { application },
  });
});

export const update = asyncHandler(async (req, res) => {
  const application = await updateApplication({
    id: req.params.id,
    payload: req.body,
    user: req.user,
  });

  res.status(200).json({
    success: true,
    message: 'Loan application updated successfully.',
    data: { application },
  });
});

export const remove = asyncHandler(async (req, res) => {
  const deleted = await softDeleteApplication({
    id: req.params.id,
    user: req.user,
  });

  res.status(200).json({
    success: true,
    message: 'Loan application deleted successfully.',
    data: { deleted },
  });
});
