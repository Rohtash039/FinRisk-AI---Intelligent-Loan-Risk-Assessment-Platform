import { apiClient } from './apiClient';

export const getDashboardOverviewRequest = async (range = 'all') => {
  const response = await apiClient.get('/dashboard/overview', {
    params: { range },
  });
  return response.data?.data;
};
