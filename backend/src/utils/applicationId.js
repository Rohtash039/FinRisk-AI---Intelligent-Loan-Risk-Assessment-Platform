import { Counter } from '../models/Counter.js';

/**
 * Generates a strictly unique, concurrency-safe human-readable application ID.
 * Format: FR-YYYY-000001
 */
export const generateApplicationId = async () => {
  const year = new Date().getUTCFullYear();
  const counterKey = `loan_application_${year}`;

  const counter = await Counter.findOneAndUpdate(
    { _id: counterKey },
    { $inc: { seq: 1 } },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );

  const paddedSequence = String(counter.seq).padStart(6, '0');
  return `FR-${year}-${paddedSequence}`;
};
