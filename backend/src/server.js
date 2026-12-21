import app from './app.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { env, validateAuthEnv } from './config/env.js';
import {
  cleanupOrphanChunkGenerations,
  recoverStaleProcessingDocuments,
  startStaleDocumentRecoveryScheduler,
  stopStaleDocumentRecoveryScheduler,
} from './services/rag/documentIngestionService.js';

let server = null;
let isShuttingDown = false;

const closeHttpServer = () =>
  new Promise((resolve, reject) => {
    if (!server) {
      return resolve();
    }
    server.close((error) => {
      if (error) {
        return reject(error);
      }
      return resolve();
    });
  });

const shutdown = async (signal) => {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;

  console.log(`[${env.serviceName}] Received ${signal}. Shutting down gracefully...`);

  const forceExitTimer = setTimeout(() => {
    console.error(`[${env.serviceName}] Graceful shutdown timed out. Forcing exit.`);
    process.exit(1);
  }, 10000);
  forceExitTimer.unref();

  try {
    stopStaleDocumentRecoveryScheduler();
    await closeHttpServer();
    await disconnectDatabase();
    clearTimeout(forceExitTimer);
    console.log(`[${env.serviceName}] Shutdown complete.`);
    process.exit(0);
  } catch (error) {
    console.error(
      `[${env.serviceName}] Error during shutdown: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    process.exit(1);
  }
};

const startServer = async () => {
  try {
    validateAuthEnv();
    await connectDatabase();

    if (env.ragRecoveryEnabled && !env.isTest) {
      try {
        await recoverStaleProcessingDocuments();
        await cleanupOrphanChunkGenerations();
      } catch (recoveryError) {
        console.error(
          `[${env.serviceName}] Initial stale RAG recovery sweep failed: ${
            recoveryError instanceof Error ? recoveryError.message : String(recoveryError)
          }`
        );
      }
      startStaleDocumentRecoveryScheduler();
    }

    server = app.listen(env.port, () => {
      console.log(
        `[${env.serviceName}] Listening on http://localhost:${env.port}${env.apiPrefix} (${env.nodeEnv})`
      );
      console.log(
        `[${env.serviceName}] Health endpoint: http://localhost:${env.port}${env.apiPrefix}/health`
      );
    });

    server.on('error', async (error) => {
      console.error(
        `[${env.serviceName}] HTTP server error: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      try {
        await disconnectDatabase();
      } catch (disconnectError) {
        console.error(
          `[${env.serviceName}] Error closing MongoDB after server failure: ${
            disconnectError instanceof Error ? disconnectError.message : String(disconnectError)
          }`
        );
      }
      process.exit(1);
    });
  } catch (error) {
    console.error(
      `[${env.serviceName}] Startup aborted: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    process.exit(1);
  }
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

startServer();
