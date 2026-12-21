import mongoose from 'mongoose';
import { env } from '../../config/env.js';
import { DocumentChunk } from '../../models/DocumentChunk.js';
import { ApiError } from '../../utils/ApiError.js';

/**
 * Returns the exact MongoDB Atlas Vector Search index definition required
 * on the `document_chunks` collection.
 */
export const getAtlasVectorIndexDefinition = ({
  indexName = env.mongoVectorIndexName,
  dimension = env.geminiEmbeddingDimension,
} = {}) => ({
  name: indexName,
  type: 'vectorSearch',
  definition: {
    fields: [
      {
        type: 'vector',
        path: 'embedding',
        numDimensions: dimension,
        similarity: 'cosine',
      },
      {
        type: 'filter',
        path: 'ownerId',
      },
      {
        type: 'filter',
        path: 'documentStatus',
      },
      {
        type: 'filter',
        path: 'documentRef',
      },
    ],
  },
});

/**
 * Queries MongoDB Atlas to inspect whether the configured Vector Search index exists and is queryable.
 * Never fabricates index readiness.
 */
export const checkVectorIndexReadiness = async ({
  indexName = env.mongoVectorIndexName,
  expectedDimension = env.geminiEmbeddingDimension,
} = {}) => {
  const indexDef = getAtlasVectorIndexDefinition({ indexName, dimension: expectedDimension });

  try {
    const db = mongoose.connection?.db;
    if (!db) {
      return {
        exists: false,
        queryable: false,
        status: 'database_disconnected',
        indexName,
        expectedDimension,
        message: 'Database is not connected.',
        requiredDefinition: indexDef,
      };
    }

    const collections = await db.listCollections({ name: 'document_chunks' }).toArray();
    if (collections.length === 0) {
      return {
        exists: false,
        queryable: false,
        status: 'collection_missing',
        indexName,
        expectedDimension,
        message: `Collection "document_chunks" does not exist yet. Create the Atlas Vector Search index "${indexName}" after uploading or creating the collection.`,
        requiredDefinition: indexDef,
      };
    }

    const indexes = await db.collection('document_chunks').listSearchIndexes().toArray();
    const matched = indexes.find((idx) => idx.name === indexName);

    if (!matched) {
      return {
        exists: false,
        queryable: false,
        status: 'missing',
        indexName,
        expectedDimension,
        message: `Atlas Vector Search index "${indexName}" was not found on "document_chunks".`,
        requiredDefinition: indexDef,
      };
    }

    const vectorField = matched.latestDefinition?.fields?.find(
      (f) => f.type === 'vector' && f.path === 'embedding'
    );
    const actualDimension = vectorField?.numDimensions ?? null;
    const dimensionMismatch = actualDimension !== null && actualDimension !== expectedDimension;

    if (dimensionMismatch) {
      return {
        exists: true,
        queryable: false,
        status: 'dimension_mismatch',
        indexName,
        expectedDimension,
        actualDimension,
        message: `Index "${indexName}" has numDimensions=${actualDimension}, expected ${expectedDimension}.`,
        requiredDefinition: indexDef,
      };
    }

    const queryable = Boolean(matched.queryable && matched.status === 'READY');
    return {
      exists: true,
      queryable,
      status: matched.status || 'UNKNOWN',
      indexName,
      expectedDimension,
      actualDimension,
      message: queryable
        ? `Atlas Vector Search index "${indexName}" is READY.`
        : `Atlas Vector Search index "${indexName}" status is ${matched.status || 'UNKNOWN'}.`,
      requiredDefinition: indexDef,
    };
  } catch (error) {
    return {
      exists: false,
      queryable: false,
      status: 'unsupported_or_unauthorized',
      indexName,
      expectedDimension,
      message:
        'Unable to inspect Atlas Search indexes. Ensure you are running on MongoDB Atlas with search index permissions.',
      detail: error?.message || '',
      requiredDefinition: indexDef,
    };
  }
};

/**
 * Executes a real MongoDB Atlas `$vectorSearch` query against `document_chunks`.
 * NEVER falls back to local cosine similarity or ordinary MongoDB queries.
 */
export const searchSimilarChunks = async ({
  queryVector,
  ownerId = null,
  documentRef = null,
  topK = env.ragTopK,
  indexName = env.mongoVectorIndexName,
  embeddingModel = env.geminiEmbeddingModel,
}) => {
  const filter = {
    documentStatus: 'ready',
  };

  if (ownerId) {
    filter.ownerId = new mongoose.Types.ObjectId(ownerId);
  }
  if (documentRef) {
    filter.documentRef = new mongoose.Types.ObjectId(documentRef);
  }

  const numCandidates = Math.max(topK * 10, 50);

  const pipeline = [
    {
      $vectorSearch: {
        index: indexName,
        path: 'embedding',
        queryVector,
        numCandidates,
        limit: topK * 2,
        filter,
      },
    },
    {
      $lookup: {
        from: 'knowledge_documents',
        localField: 'documentRef',
        foreignField: '_id',
        as: '_docMeta',
      },
    },
    {
      $unwind: '$_docMeta',
    },
    {
      $match: {
        embeddingModel,
        '_docMeta.status': { $ne: 'deleting' },
        $expr: {
          $cond: [
            { $gt: ['$_docMeta.activeChunkGeneration', 0] },
            { $eq: ['$chunkGeneration', '$_docMeta.activeChunkGeneration'] },
            {
              // Backward compatibility for legacy chunks created before generation tracking
              $or: [
                { $eq: [{ $type: '$chunkGeneration' }, 'missing'] },
                { $eq: ['$chunkGeneration', null] },
                { $eq: ['$chunkGeneration', 1] },
              ],
            },
          ],
        },
      },
    },
    {
      $limit: topK,
    },
    {
      $project: {
        _id: 0,
        chunkId: 1,
        documentRef: { $toString: '$documentRef' },
        documentId: 1,
        sourceFilename: 1,
        documentTitle: 1,
        category: 1,
        text: 1,
        pageStart: 1,
        pageEnd: 1,
        chunkIndex: 1,
        sectionTitle: 1,
        chunkGeneration: 1,
        embeddingModel: 1,
        embeddingDimension: 1,
        score: { $meta: 'vectorSearchScore' },
      },
    },
  ];

  try {
    const results = await DocumentChunk.aggregate(pipeline);

    // MongoDB Atlas returns [] silently when a $vectorSearch index does not exist yet
    // or is still building — explicitly verify readiness instead of masking missing indexes!
    if (results.length === 0) {
      const readiness = await checkVectorIndexReadiness({
        indexName,
        expectedDimension: queryVector.length,
      });
      if (!readiness.queryable) {
        throw new ApiError(
          503,
          `${readiness.message} Create the index on "document_chunks" with cosine similarity and ${queryVector.length} dimensions. See docs/ATLAS_VECTOR_SEARCH.md.`,
          {
            indexName,
            indexStatus: readiness.status,
            expectedDimension: queryVector.length,
          }
        );
      }
    }

    return results;
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }

    const msg = String(error?.message || '').toLowerCase();

    if (
      msg.includes('$vectorsearch') ||
      msg.includes('index not found') ||
      msg.includes('no index') ||
      msg.includes('search index') ||
      msg.includes('planexecutor') ||
      error?.code === 31082 ||
      error?.code === 40324
    ) {
      throw new ApiError(
        503,
        `MongoDB Atlas Vector Search index "${indexName}" is missing or not ready on "document_chunks" (expected ${queryVector.length} dimensions, cosine similarity). See docs/ATLAS_VECTOR_SEARCH.md for the exact index definition.`,
        {
          indexName,
          expectedDimension: queryVector.length,
        }
      );
    }

    throw new ApiError(502, 'Vector search query failed on MongoDB Atlas.');
  }
};
