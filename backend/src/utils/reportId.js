import { Counter } from '../models/Counter.js';

/**
 * Generates a unique, concurrency-safe human-readable compliance report ID.
 * Format: RP-YYYY-000001
 */
export const generateReportId = async () => {
  const year = new Date().getUTCFullYear();
  const counterKey = `compliance_report_${year}`;

  const counter = await Counter.findOneAndUpdate(
    { _id: counterKey },
    { $inc: { seq: 1 } },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );

  return `RP-${year}-${String(counter.seq).padStart(6, '0')}`;
};
