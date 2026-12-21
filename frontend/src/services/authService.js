import { apiClient } from './apiClient';

export const registerRequest = async ({ fullName, email, password }) => {
  const response = await apiClient.post('/auth/register', {
    fullName,
    email,
    password,
  });
  return response.data?.data?.user;
};

export const loginRequest = async ({ email, password }) => {
  const response = await apiClient.post('/auth/login', {
    email,
    password,
  });
  return response.data?.data?.user;
};

export const getGoogleAuthConfigRequest = async () => {
  const response = await apiClient.get('/auth/google/config');
  return response.data?.data;
};

export const googleLoginRequest = async (credential) => {
  const response = await apiClient.post('/auth/google', { credential });
  return response.data?.data?.user;
};

export const logoutRequest = async () => {
  const response = await apiClient.post('/auth/logout');
  return response.data;
};

export const getCurrentUserRequest = async () => {
  const response = await apiClient.get('/auth/me');
  return response.data?.data?.user;
};
