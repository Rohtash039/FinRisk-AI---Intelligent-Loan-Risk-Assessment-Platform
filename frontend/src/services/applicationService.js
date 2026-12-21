import { apiClient } from './apiClient';

export const listApplicationsRequest = async (params = {}) => {
  const response = await apiClient.get('/applications', { params });
  return response.data?.data;
};

export const getApplicationByIdRequest = async (id) => {
  const response = await apiClient.get(`/applications/${id}`);
  return response.data?.data?.application;
};

export const createApplicationRequest = async (payload) => {
  const response = await apiClient.post('/applications', payload);
  return response.data?.data?.application;
};

export const updateApplicationRequest = async (id, payload) => {
  const response = await apiClient.patch(`/applications/${id}`, payload);
  return response.data?.data?.application;
};

export const deleteApplicationRequest = async (id) => {
  const response = await apiClient.delete(`/applications/${id}`);
  return response.data?.data?.deleted;
};
