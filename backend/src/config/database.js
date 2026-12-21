import mongoose from 'mongoose';
import { env, validateDatabaseEnv } from './env.js';

const READY_STATE_LABELS = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

const CONNECTION_OPTIONS = {
  serverSelectionTimeoutMS: 10000,
  connectTimeoutMS: 10000,
  socketTimeoutMS: 45000,
  maxPoolSize: 10,
};

let connectionPromise = null;
let listenersRegistered = false;

/**
 * Strips potential credential-bearing URIs from error messages before logging.
 */
const sanitizeErrorMessage = (error) => {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.replace(/mongodb(\+srv)?:\/\/\S+/gi, '[REDACTED_MONGODB_URI]');
};

const registerConnectionListeners = () => {
  if (listenersRegistered) {
    return;
  }

  mongoose.connection.on('connected', () => {
    console.log(`[${env.serviceName}] MongoDB connection established (readyState=1).`);
  });

  mongoose.connection.on('reconnected', () => {
    console.log(`[${env.serviceName}] MongoDB reconnected (readyState=1).`);
  });

  mongoose.connection.on('disconnected', () => {
    console.warn(`[${env.serviceName}] MongoDB disconnected (readyState=0).`);
  });

  mongoose.connection.on('error', (error) => {
    console.error(`[${env.serviceName}] MongoDB runtime error: ${sanitizeErrorMessage(error)}`);
  });

  listenersRegistered = true;
};

/**
 * Returns the live Mongoose connection state without exposing credentials or internal host details.
 */
export const getDatabaseStatus = () => {
  const readyState = mongoose.connection.readyState;
  const status = READY_STATE_LABELS[readyState] || 'disconnected';

  return {
    status,
    readyState,
    isConnected: readyState === 1,
  };
};

/**
 * Opens a single shared Mongoose connection to MongoDB Atlas.
 * Safe against concurrent calls and fails explicitly if MONGODB_URI is missing or unreachable.
 */
export const connectDatabase = async () => {
  validateDatabaseEnv();

  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  if (connectionPromise) {
    return connectionPromise;
  }

  mongoose.set('strictQuery', true);
  registerConnectionListeners();

  const options = {
    ...CONNECTION_OPTIONS,
    ...(env.mongoDbName ? { dbName: env.mongoDbName } : {}),
  };

  console.log(`[${env.serviceName}] Connecting to MongoDB Atlas...`);

  connectionPromise = mongoose
    .connect(env.mongoUri, options)
    .then((instance) => {
      const dbLabel = instance.connection.name || '(default)';
      console.log(`[${env.serviceName}] Active MongoDB database: ${dbLabel}`);
      return instance.connection;
    })
    .catch((error) => {
      throw new Error(`MongoDB connection failed: ${sanitizeErrorMessage(error)}`);
    })
    .finally(() => {
      connectionPromise = null;
    });

  return connectionPromise;
};

/**
 * Gracefully closes the active Mongoose connection.
 */
export const disconnectDatabase = async () => {
  if (mongoose.connection.readyState === 0) {
    return;
  }

  await mongoose.connection.close();
  console.log(`[${env.serviceName}] MongoDB connection closed cleanly.`);
};
