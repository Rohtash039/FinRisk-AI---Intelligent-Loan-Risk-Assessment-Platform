import { getDashboardOverview } from '../services/dashboardService.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const overview = asyncHandler(async (req, res) => {
  const data = await getDashboardOverview({
    range: req.query.range,
    user: req.user,
  });

  res.status(200).json({
    success: true,
    data,
  });
});
