import { Counter } from '../models/Counter.js';

/**
 * Generates a unique, concurrency-safe human-readable conversation ID.
 * Format: CV-YYYY-000001
 */
export const generateConversationId = async () => {
  const year = new Date().getUTCFullYear();
  const counterKey = `conversation_${year}`;

  const counter = await Counter.findOneAndUpdate(
    { _id: counterKey },
    { $inc: { seq: 1 } },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );

  return `CV-${year}-${String(counter.seq).padStart(6, '0')}`;
};
