import { Readable } from 'node:stream';
import mongoose from 'mongoose';
import { ApiError } from '../../utils/ApiError.js';

const REPORTS_BUCKET_NAME = 'compliance_reports';

const getReportsBucket = () => {
  const db = mongoose.connection?.db;
  if (!db) {
    throw new ApiError(503, 'Database storage is unavailable.');
  }
  return new mongoose.mongo.GridFSBucket(db, {
    bucketName: REPORTS_BUCKET_NAME,
  });
};

export const uploadReportBufferToGridFs = async ({
  buffer,
  reportId,
  ownerId,
  filename,
  mimeType = 'application/pdf',
}) => {
  const bucket = getReportsBucket();
  const internalName = `${reportId}.pdf`;

  return new Promise((resolve, reject) => {
    const uploadStream = bucket.openUploadStream(internalName, {
      contentType: mimeType,
      metadata: {
        reportId,
        ownerId: ownerId.toString(),
        filename,
      },
    });

    uploadStream.on('error', reject);
    uploadStream.on('finish', () => resolve(uploadStream.id));

    Readable.from(buffer).pipe(uploadStream);
  });
};

export const openReportDownloadStream = (gridFsFileId) => {
  const bucket = getReportsBucket();
  return bucket.openDownloadStream(new mongoose.Types.ObjectId(gridFsFileId));
};

export const deleteReportFromGridFs = async (gridFsFileId) => {
  if (!gridFsFileId) return;
  const bucket = getReportsBucket();

  try {
    await bucket.delete(new mongoose.Types.ObjectId(gridFsFileId));
  } catch (error) {
    if (!/file not found/i.test(error?.message || '')) {
      throw error;
    }
  }
};
