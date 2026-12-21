import { apiClient } from './apiClient';

export const createAssessmentRequest = async (applicationMongoId) => {
  const response = await apiClient.post(`/applications/${applicationMongoId}/assessments`, {}, {
    timeout: 20000,
  });
  return response.data?.data?.assessment;
};

export const listAssessmentsRequest = async (params = {}) => {
  const response = await apiClient.get('/assessments', { params });
  return response.data?.data;
};

export const getAssessmentByIdRequest = async (assessmentId) => {
  const response = await apiClient.get(`/assessments/${assessmentId}`);
  return response.data?.data?.assessment;
};

export const getApplicationAssessmentsRequest = async (applicationMongoId, params = {}) => {
  const response = await apiClient.get(`/applications/${applicationMongoId}/assessments`, {
    params,
  });
  return response.data?.data;
};

export const getGlobalExplainabilityRequest = async () => {
  const response = await apiClient.get('/assessments/explainability/global', {
    timeout: 15000,
  });
  return response.data?.data;
};
