import { Counter } from '../models/Counter.js';

/**
 * Generates a unique, concurrency-safe human-readable knowledge document ID.
 * Format: KD-YYYY-000001
 */
export const generateDocumentId = async () => {
  const year = new Date().getUTCFullYear();
  const counterKey = `knowledge_document_${year}`;

  const counter = await Counter.findOneAndUpdate(
    { _id: counterKey },
    { $inc: { seq: 1 } },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );

  return `KD-${year}-${String(counter.seq).padStart(6, '0')}`;
};
