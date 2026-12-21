/**
 * Explicit, Safe & Idempotent MongoDB Index Migration for Fix 10 RAG Chunk Generations.
 *
 * Replaces the legacy unique index:
 *   { documentRef: 1, chunkIndex: 1 } (unique: true)
 * with the generation-aware unique index:
 *   { documentRef: 1, chunkGeneration: 1, chunkIndex: 1 } (unique: true)
 *
 * Usage (from backend/):
 *   npm run migrate:chunk-indexes
 *   node src/scripts/migrateChunkGenerationIndex.js --dry-run
 *
 * Safety guarantees:
 * - Never runs automatically during server startup.
 * - Detects legacy/target indexes by actual key specification, not hardcoded index names.
 * - Validates there are zero duplicate (documentRef, chunkGeneration, chunkIndex) records
 *   BEFORE creating or dropping any index (treating missing and null generation identically).
 * - Creates and verifies the new unique index BEFORE dropping any conflicting legacy unique index.
 * - Preserves all unrelated indexes, legacy chunks (no arbitrary generation reassignment), and PDFs.
 * - Fully idempotent: safe to re-run multiple times.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { connectDatabase, disconnectDatabase } from '../config/database.js';

export const CHUNKS_COLLECTION_NAME = 'document_chunks';

export const LEGACY_CHUNK_UNIQUE_KEY = Object.freeze({
  documentRef: 1,
  chunkIndex: 1,
});

export const NEW_CHUNK_UNIQUE_KEY = Object.freeze({
  documentRef: 1,
  chunkGeneration: 1,
  chunkIndex: 1,
});

export const NEW_CHUNK_UNIQUE_INDEX_NAME = 'documentRef_1_chunkGeneration_1_chunkIndex_1';

export const SUPPORTING_GENERATION_STATUS_KEY = Object.freeze({
  documentRef: 1,
  chunkGeneration: 1,
  documentStatus: 1,
});

export const SUPPORTING_GENERATION_STATUS_INDEX_NAME =
  'documentRef_1_chunkGeneration_1_documentStatus_1';

const keysMatchExact = (actualKey, expectedKey) => {
  const actualEntries = Object.entries(actualKey || {});
  const expectedEntries = Object.entries(expectedKey || {});
  if (actualEntries.length !== expectedEntries.length) {
    return false;
  }
  return actualEntries.every(
    ([field, dir], idx) => expectedEntries[idx][0] === field && expectedEntries[idx][1] === dir
  );
};

const findDuplicateGenerationKeys = async (collection) => {
  return collection
    .aggregate([
      {
        $group: {
          _id: {
            documentRef: '$documentRef',
            chunkGeneration: { $ifNull: ['$chunkGeneration', null] },
            chunkIndex: '$chunkIndex',
          },
          count: { $sum: 1 },
          chunkIds: { $push: '$chunkId' },
          ids: { $push: '$_id' },
        },
      },
      { $match: { count: { $gt: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 25 },
    ])
    .toArray();
};

const formatDuplicatesError = (duplicates) => {
  const details = duplicates
    .map((dup) => {
      const docRef = String(dup._id?.documentRef);
      const gen = dup._id?.chunkGeneration === null ? 'null/missing' : String(dup._id.chunkGeneration);
      const idx = String(dup._id?.chunkIndex);
      const ids = (dup.chunkIds || []).slice(0, 5).join(', ');
      return `(documentRef=${docRef}, chunkGeneration=${gen}, chunkIndex=${idx}, count=${dup.count}, chunkIds=[${ids}])`;
    })
    .join('; ');

  return new Error(
    `Migration aborted: found ${duplicates.length} duplicate chunk key group(s) that conflict with unique index { documentRef: 1, chunkGeneration: 1, chunkIndex: 1 }. No records were deleted and no indexes were modified. Conflicts: ${details}`
  );
};

/**
 * Migrates `document_chunks` indexes safely and idempotently.
 */
export const migrateChunkGenerationIndexes = async ({
  db = mongoose.connection?.db,
  collectionName = CHUNKS_COLLECTION_NAME,
  dryRun = false,
  logger = console,
} = {}) => {
  if (!db) {
    throw new Error('Database connection is required before running index migration.');
  }

  const existingCollections = await db.listCollections({ name: collectionName }).toArray();
  const collectionExists = existingCollections.length > 0;
  const collection = db.collection(collectionName);

  if (!collectionExists) {
    if (dryRun) {
      logger.log(
        `[migrateChunkIndexes] (dry-run) Collection "${collectionName}" does not exist yet. Would create unique index "${NEW_CHUNK_UNIQUE_INDEX_NAME}".`
      );
      return {
        status: 'dry_run',
        collectionExisted: false,
        legacyChunkCount: 0,
        createdNewIndex: false,
        droppedLegacyIndexes: [],
        preservedIndexNames: [],
      };
    }

    await collection.createIndex(NEW_CHUNK_UNIQUE_KEY, {
      unique: true,
      name: NEW_CHUNK_UNIQUE_INDEX_NAME,
    });
    await collection.createIndex(SUPPORTING_GENERATION_STATUS_KEY, {
      name: SUPPORTING_GENERATION_STATUS_INDEX_NAME,
    });

    logger.log(
      `[migrateChunkIndexes] Fresh collection "${collectionName}" initialized with "${NEW_CHUNK_UNIQUE_INDEX_NAME}".`
    );
    return {
      status: 'migrated',
      collectionExisted: false,
      legacyChunkCount: 0,
      createdNewIndex: true,
      droppedLegacyIndexes: [],
      preservedIndexNames: [NEW_CHUNK_UNIQUE_INDEX_NAME, SUPPORTING_GENERATION_STATUS_INDEX_NAME],
    };
  }

  // 1. Inspect existing indexes by actual key definition (not hardcoded names)
  const indexes = await collection.indexes();
  const legacyUniqueIndexes = indexes.filter(
    (idx) => Boolean(idx.unique) && keysMatchExact(idx.key, LEGACY_CHUNK_UNIQUE_KEY)
  );
  const matchingNewIndexes = indexes.filter((idx) => keysMatchExact(idx.key, NEW_CHUNK_UNIQUE_KEY));
  const existingNewUnique = matchingNewIndexes.find((idx) => Boolean(idx.unique)) || null;
  const existingNewNonUnique = matchingNewIndexes.find((idx) => !idx.unique) || null;
  const hasSupportingIndex = indexes.some((idx) =>
    keysMatchExact(idx.key, SUPPORTING_GENERATION_STATUS_KEY)
  );

  // Refuse to weaken or silently overwrite a conflicting non-unique index on the target key
  if (existingNewNonUnique && !existingNewUnique) {
    throw new Error(
      `Migration aborted: found existing non-unique index "${existingNewNonUnique.name}" on { documentRef: 1, chunkGeneration: 1, chunkIndex: 1 }. Resolve it manually before creating the required unique index.`
    );
  }

  // 2. Read-only legacy data check (do NOT mutate or reassign legacy chunks)
  const legacyChunkCount = await collection.countDocuments({
    $or: [{ chunkGeneration: { $exists: false } }, { chunkGeneration: null }],
  });

  // 3. Validate no duplicates would prevent creating the new unique index
  const duplicates = await findDuplicateGenerationKeys(collection);
  if (duplicates.length > 0) {
    throw formatDuplicatesError(duplicates);
  }

  const preservedIndexNames = indexes
    .filter((idx) => !legacyUniqueIndexes.some((leg) => leg.name === idx.name))
    .map((idx) => idx.name);

  if (existingNewUnique && legacyUniqueIndexes.length === 0 && hasSupportingIndex) {
    logger.log(
      `[migrateChunkIndexes] Already migrated: unique index "${existingNewUnique.name}" present, no legacy unique index found (legacy chunks preserved: ${legacyChunkCount}).`
    );
    return {
      status: 'already_migrated',
      collectionExisted: true,
      legacyChunkCount,
      createdNewIndex: false,
      droppedLegacyIndexes: [],
      preservedIndexNames,
    };
  }

  if (dryRun) {
    logger.log(
      `[migrateChunkIndexes] (dry-run) legacyUniqueIndexes=[${legacyUniqueIndexes.map((i) => i.name).join(', ')}], createNewUnique=${!existingNewUnique}, legacyChunks=${legacyChunkCount}. No changes made.`
    );
    return {
      status: 'dry_run',
      collectionExisted: true,
      legacyChunkCount,
      createdNewIndex: false,
      droppedLegacyIndexes: [],
      preservedIndexNames,
      wouldCreateNewIndex: !existingNewUnique,
      wouldDropLegacyIndexes: legacyUniqueIndexes.map((i) => i.name),
    };
  }

  // 4. Create the new generation-aware unique index FIRST (before dropping any legacy index)
  let createdNewIndex = false;
  if (!existingNewUnique) {
    await collection.createIndex(NEW_CHUNK_UNIQUE_KEY, {
      unique: true,
      name: NEW_CHUNK_UNIQUE_INDEX_NAME,
    });
    createdNewIndex = true;
  }

  if (!hasSupportingIndex) {
    await collection.createIndex(SUPPORTING_GENERATION_STATUS_KEY, {
      name: SUPPORTING_GENERATION_STATUS_INDEX_NAME,
    });
  }

  // 5. Re-verify the new unique index actually exists before dropping any legacy unique index
  const verifiedIndexes = await collection.indexes();
  const verifiedNewUnique = verifiedIndexes.find(
    (idx) => Boolean(idx.unique) && keysMatchExact(idx.key, NEW_CHUNK_UNIQUE_KEY)
  );
  if (!verifiedNewUnique) {
    throw new Error(
      'Migration aborted: could not verify the new unique index { documentRef: 1, chunkGeneration: 1, chunkIndex: 1 }. Legacy unique index was NOT dropped.'
    );
  }

  // 6. Drop conflicting legacy unique index(es) by actual discovered name
  const droppedLegacyIndexes = [];
  for (const leg of legacyUniqueIndexes) {
    await collection.dropIndex(leg.name);
    droppedLegacyIndexes.push(leg.name);
  }

  logger.log(
    `[migrateChunkIndexes] Migration complete: createdNewIndex=${createdNewIndex}, droppedLegacyIndexes=[${droppedLegacyIndexes.join(', ')}], legacyChunksPreserved=${legacyChunkCount}.`
  );

  return {
    status: 'migrated',
    collectionExisted: true,
    legacyChunkCount,
    createdNewIndex,
    droppedLegacyIndexes,
    preservedIndexNames,
  };
};

const runCli = async () => {
  const dryRun = process.argv.includes('--dry-run');
  await connectDatabase();
  try {
    await migrateChunkGenerationIndexes({ dryRun });
  } finally {
    await disconnectDatabase();
  }
};

const currentFile = fileURLToPath(import.meta.url);
const executedFile = process.argv[1] ? path.resolve(process.argv[1]) : '';

if (currentFile === executedFile) {
  runCli().catch((error) => {
    console.error(
      `[migrateChunkIndexes] Failed: ${error instanceof Error ? error.message : String(error)}`
    );
    process.exit(1);
  });
}
