import { apiClient } from './apiClient';

export const listUsersRequest = async (params = {}) => {
  const response = await apiClient.get('/users', { params });
  return response.data?.data?.users ?? [];
};

export const updateUserStatusRequest = async (userId, isActive) => {
  const response = await apiClient.patch(`/users/${userId}/status`, { isActive });
  return response.data?.data?.user;
};
