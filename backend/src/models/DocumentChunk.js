import mongoose from 'mongoose';

const documentChunkSchema = new mongoose.Schema(
  {
    chunkId: {
      type: String,
      required: true,
      unique: true,
      immutable: true,
      trim: true,
    },
    documentRef: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'KnowledgeDocument',
      required: true,
      immutable: true,
      index: true,
    },
    documentId: {
      type: String,
      required: true,
      immutable: true,
      trim: true,
      index: true,
    },
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
      index: true,
    },
    documentStatus: {
      type: String,
      enum: ['staging', 'ready', 'superseded', 'deleting'],
      default: 'ready',
      required: true,
      index: true,
    },
    chunkGeneration: {
      type: Number,
      default: 1,
      min: 1,
      index: true,
    },
    sourceFilename: {
      type: String,
      required: true,
      trim: true,
    },
    documentTitle: {
      type: String,
      required: true,
      trim: true,
    },
    category: {
      type: String,
      required: true,
      trim: true,
    },
    text: {
      type: String,
      required: true,
      minlength: 1,
    },
    pageStart: {
      type: Number,
      required: true,
      min: 1,
    },
    pageEnd: {
      type: Number,
      required: true,
      min: 1,
    },
    chunkIndex: {
      type: Number,
      required: true,
      min: 0,
    },
    sectionTitle: {
      type: String,
      default: '',
      trim: true,
    },
    embedding: {
      type: [Number],
      required: true,
      validate: {
        validator: (arr) =>
          Array.isArray(arr) && arr.length > 0 && arr.every((n) => Number.isFinite(n)),
        message: 'Embedding must be a non-empty array of finite numbers.',
      },
    },
    embeddingModel: {
      type: String,
      required: true,
      trim: true,
    },
    embeddingDimension: {
      type: Number,
      required: true,
      min: 1,
    },
  },
  {
    collection: 'document_chunks',
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
  }
);

documentChunkSchema.index({ ownerId: 1, documentStatus: 1, documentRef: 1 });
documentChunkSchema.index({ documentRef: 1, chunkGeneration: 1, documentStatus: 1 });
documentChunkSchema.index({ documentRef: 1, chunkGeneration: 1, chunkIndex: 1 }, { unique: true });

export const DocumentChunk = mongoose.model('DocumentChunk', documentChunkSchema);
export default DocumentChunk;
