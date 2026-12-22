import axios from 'axios';

export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL?.replace(/\/+$/, '') || 'http://localhost:5000/api/v1';

export const ML_SERVICE_URL =
  import.meta.env.VITE_ML_SERVICE_URL?.replace(/\/+$/, '') || 'http://localhost:8000';

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 30000,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

export const mlClient = axios.create({
  baseURL: ML_SERVICE_URL,
  timeout: 8000,
  headers: {
    'Content-Type': 'application/json',
  },
});

/**
 * Normalizes Axios errors into a predictable shape for UI ErrorState components.
 */
export const formatApiError = (error) => {
  if (error?.response?.data?.error?.message) {
    return error.response.data.error.message;
  }
  if (error?.response?.status) {
    return `Service responded with HTTP ${error.response.status}`;
  }
  if (error?.code === 'ECONNABORTED') {
    return 'Request timed out while waiting for the service.';
  }
  if (error?.message === 'Network Error') {
    return 'Unable to reach service. Confirm it is running and CORS allows this origin.';
  }
  return error?.message || 'Unexpected network error.';
};
