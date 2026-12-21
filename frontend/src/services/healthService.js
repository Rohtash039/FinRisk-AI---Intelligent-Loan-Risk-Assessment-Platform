import { apiClient, formatApiError } from './apiClient';

/**
 * Fetches live backend & internal microservice readiness through the authenticated/proxied
 * Express gateway (`/api/v1/health/ready`) so internal-only Docker ports (5000, 8000, 8001)
 * never need to be exposed to the browser.
 */
export const fetchReadinessHealth = async () => {
  try {
    const response = await apiClient.get('/health/ready');
    const data = response.data?.data ?? response.data;
    const checkedAt = new Date().toISOString();
    const deps = data?.dependencies || {};

    return {
      backend: {
        ok: Boolean(data?.success),
        data: {
          service: data?.service,
          environment: data?.environment,
          overallStatus: data?.overallStatus,
          database: deps.database,
        },
        checkedAt,
      },
      mlService: {
        ok: deps.mlService?.status === 'ready',
        data: deps.mlService || null,
        error:
          deps.mlService?.status !== 'ready'
            ? `ML service status: ${deps.mlService?.status || 'unavailable'}`
            : null,
        checkedAt,
      },
      assistantService: {
        ok: deps.assistantService?.status === 'ready',
        data: deps.assistantService || null,
        error:
          deps.assistantService?.status !== 'ready'
            ? `Assistant service status: ${deps.assistantService?.status || 'unavailable'}`
            : null,
        checkedAt,
      },
    };
  } catch (error) {
    const message = formatApiError(error);
    const checkedAt = new Date().toISOString();
    return {
      backend: { ok: false, error: message, checkedAt },
      mlService: { ok: false, error: message, checkedAt },
      assistantService: { ok: false, error: message, checkedAt },
    };
  }
};

export const fetchBackendHealth = async () => {
  const result = await fetchReadinessHealth();
  return result.backend;
};

export const fetchMlServiceHealth = async () => {
  const result = await fetchReadinessHealth();
  return result.mlService;
};
