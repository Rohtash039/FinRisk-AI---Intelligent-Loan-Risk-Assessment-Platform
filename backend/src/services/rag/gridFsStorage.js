import { Readable } from 'node:stream';
import mongoose from 'mongoose';
import { env } from '../../config/env.js';
import { ApiError } from '../../utils/ApiError.js';

const getBucket = () => {
  const db = mongoose.connection?.db;
  if (!db) {
    throw new ApiError(503, 'Database storage is unavailable.');
  }
  return new mongoose.mongo.GridFSBucket(db, {
    bucketName: env.ragGridFsBucket,
  });
};

/**
 * Stores a validated PDF privately inside MongoDB GridFS (never inside regular doc fields).
 */
export const uploadPdfToGridFs = async ({ buffer, documentId, ownerId, safeFilename }) => {
  const bucket = getBucket();
  const internalName = `${documentId}.pdf`;

  return new Promise((resolve, reject) => {
    const uploadStream = bucket.openUploadStream(internalName, {
      contentType: 'application/pdf',
      metadata: {
        documentId,
        ownerId: ownerId.toString(),
        originalFilename: safeFilename,
      },
    });

    uploadStream.on('error', reject);
    uploadStream.on('finish', () => resolve(uploadStream.id));

    Readable.from(buffer).pipe(uploadStream);
  });
};

export const openPdfDownloadStream = (gridFsFileId) => {
  const bucket = getBucket();
  return bucket.openDownloadStream(new mongoose.Types.ObjectId(gridFsFileId));
};

export const readPdfBufferFromGridFs = async (gridFsFileId) => {
  const stream = openPdfDownloadStream(gridFsFileId);
  const chunks = [];

  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  return Buffer.concat(chunks);
};

export const deletePdfFromGridFs = async (gridFsFileId) => {
  if (!gridFsFileId) return;
  const bucket = getBucket();

  try {
    await bucket.delete(new mongoose.Types.ObjectId(gridFsFileId));
  } catch (error) {
    // Ignore already-deleted GridFS files during cleanup retries
    if (!/file not found/i.test(error?.message || '')) {
      throw error;
    }
  }
};
