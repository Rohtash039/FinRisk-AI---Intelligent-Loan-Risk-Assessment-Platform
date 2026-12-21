import { getHealthStatus, getLivenessStatus, getReadinessStatus } from '../services/healthService.js';

export const checkHealth = (_req, res) => {
  const { httpStatus, payload } = getHealthStatus();
  res.status(httpStatus).json(payload);
};

export const checkLive = (_req, res) => {
  const { httpStatus, payload } = getLivenessStatus();
  res.status(httpStatus).json(payload);
};

export const checkReady = async (_req, res) => {
  const { httpStatus, payload } = await getReadinessStatus();
  res.status(httpStatus).json(payload);
};
