import { getDatabaseStatus } from '../config/database.js';
import { env, isGeminiConfigured, isInternalAuthConfigured } from '../config/env.js';

const probeService = async (url, timeoutMs = 2500) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  try {
    const res = await fetch(url, { signal: controller.signal });
    const latencyMs = Date.now() - startedAt;
    return {
      status: res.ok ? 'ready' : 'degraded',
      httpStatus: res.status,
      latencyMs,
    };
  } catch (error) {
    return {
      status: error?.name === 'AbortError' ? 'timeout' : 'unavailable',
      latencyMs: Date.now() - startedAt,
    };
  } finally {
    clearTimeout(timer);
  }
};

export const getHealthStatus = () => {
  const database = getDatabaseStatus();
  const isHealthy = database.isConnected;

  return {
    httpStatus: isHealthy ? 200 : 503,
    payload: {
      success: isHealthy,
      service: env.serviceName,
      version: env.serviceVersion,
      environment: env.nodeEnv,
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      database: {
        status: database.status,
        readyState: database.readyState,
      },
      mlService: {
        configuredUrl: env.mlServiceUrl,
        status: 'not_checked',
      },
    },
  };
};

export const getLivenessStatus = () => ({
  httpStatus: 200,
  payload: {
    status: 'alive',
    service: env.serviceName,
    version: env.serviceVersion,
    environment: env.nodeEnv,
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
  },
});

export const getReadinessStatus = async () => {
  const database = getDatabaseStatus();
  const [mlProbe, assistantProbe] = await Promise.all([
    probeService(`${env.mlServiceUrl}/ready`, 2500),
    probeService(`${env.langgraphServiceUrl}/health`, 2500),
  ]);

  const isCoreReady = database.isConnected;
  const allDepsReady =
    isCoreReady && mlProbe.status === 'ready' && assistantProbe.status === 'ready';

  return {
    httpStatus: isCoreReady ? 200 : 503,
    payload: {
      success: isCoreReady,
      overallStatus: allDepsReady ? 'ready' : isCoreReady ? 'degraded' : 'unavailable',
      service: env.serviceName,
      environment: env.nodeEnv,
      timestamp: new Date().toISOString(),
      dependencies: {
        database: {
          status: database.status,
          readyState: database.readyState,
          required: true,
        },
        mlService: {
          ...mlProbe,
          required: false,
        },
        assistantService: {
          ...assistantProbe,
          internalAuthConfigured: isInternalAuthConfigured(),
          geminiConfigured: isGeminiConfigured(),
          required: false,
        },
      },
    },
  };
};
