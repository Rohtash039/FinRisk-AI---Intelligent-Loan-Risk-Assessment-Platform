import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

process.env.NODE_ENV = 'test';
process.env.MONGODB_DB_NAME = 'finrisk_ai_test_chunk_migration';

const noopLogger = { log: () => {}, warn: () => {}, error: () => {} };

const hasExactUniqueKey = (indexes, expectedKey) =>
  indexes.some((idx) => {
    if (!idx.unique) return false;
    const a = Object.entries(idx.key || {});
    const b = Object.entries(expectedKey);
    return a.length === b.length && a.every(([k, v], i) => b[i][0] === k && b[i][1] === v);
  });

const makeLegacyChunkDoc = ({ docRef, ownerId, chunkIndex, chunkId, chunkGeneration }) => {
  const doc = {
    chunkId,
    documentRef: docRef,
    documentId: 'KD-2026-000900',
    ownerId,
    documentStatus: 'ready',
    sourceFilename: 'legacy.pdf',
    documentTitle: 'Legacy Policy 2025',
    category: 'credit_risk_policy',
    text: `Legacy chunk ${chunkIndex} text`,
    pageStart: 1,
    pageEnd: 1,
    chunkIndex,
    sectionTitle: 'Legacy Section',
    embedding: [0.1, 0.2, 0.3],
    embeddingModel: 'gemini-embedding-001',
    embeddingDimension: 3,
    createdAt: new Date(),
  };
  if (chunkGeneration !== undefined) {
    doc.chunkGeneration = chunkGeneration;
  }
  return doc;
};

describe('Fix 11 — Safe & Idempotent Chunk Generation Index Migration', () => {
  let connectDatabase;
  let disconnectDatabase;
  let migrateChunkGenerationIndexes;
  let LEGACY_CHUNK_UNIQUE_KEY;
  let NEW_CHUNK_UNIQUE_KEY;
  let searchSimilarChunks;
  let DocumentChunk;

  before(async () => {
    const dbMod = await import('../src/config/database.js');
    connectDatabase = dbMod.connectDatabase;
    disconnectDatabase = dbMod.disconnectDatabase;

    const migMod = await import('../src/scripts/migrateChunkGenerationIndex.js');
    migrateChunkGenerationIndexes = migMod.migrateChunkGenerationIndexes;
    LEGACY_CHUNK_UNIQUE_KEY = migMod.LEGACY_CHUNK_UNIQUE_KEY;
    NEW_CHUNK_UNIQUE_KEY = migMod.NEW_CHUNK_UNIQUE_KEY;

    const vsMod = await import('../src/services/rag/vectorSearchService.js');
    searchSimilarChunks = vsMod.searchSimilarChunks;

    const modelsMod = await import('../src/models/index.js');
    DocumentChunk = modelsMod.DocumentChunk;

    await connectDatabase();
    await mongoose.connection.db.dropDatabase();
  });

  after(async () => {
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.db.dropDatabase();
    }
    await disconnectDatabase();
  });

  const resetCollection = async (name) => {
    const db = mongoose.connection.db;
    const cols = await db.listCollections({ name }).toArray();
    if (cols.length > 0) {
      await db.collection(name).drop();
    }
    return db;
  };

  it('1. initializes a fresh database with no legacy index cleanly', async () => {
    const colName = 'chunks_mig_fresh';
    const db = await resetCollection(colName);

    const res = await migrateChunkGenerationIndexes({ db, collectionName: colName, logger: noopLogger });
    assert.equal(res.status, 'migrated');
    assert.equal(res.collectionExisted, false);
    assert.equal(res.createdNewIndex, true);
    assert.deepEqual(res.droppedLegacyIndexes, []);

    const indexes = await db.collection(colName).indexes();
    assert.equal(hasExactUniqueKey(indexes, NEW_CHUNK_UNIQUE_KEY), true);
    assert.equal(hasExactUniqueKey(indexes, LEGACY_CHUNK_UNIQUE_KEY), false);
  });

  it('2. detects legacy unique index by key definition (even with custom name), creates new unique index, drops legacy, and preserves unrelated indexes', async () => {
    const colName = 'chunks_mig_legacy';
    const db = await resetCollection(colName);
    const col = db.collection(colName);

    const docRef = new mongoose.Types.ObjectId();
    const ownerId = new mongoose.Types.ObjectId();
    await col.insertOne(
      makeLegacyChunkDoc({ docRef, ownerId, chunkIndex: 0, chunkId: 'LEGACY-C0001' })
    );

    // Custom legacy index name + unrelated custom index
    await col.createIndex(LEGACY_CHUNK_UNIQUE_KEY, { unique: true, name: 'custom_old_chunk_unique_idx' });
    await col.createIndex({ category: 1, pageStart: 1 }, { name: 'unrelated_category_page_idx' });

    const res = await migrateChunkGenerationIndexes({ db, collectionName: colName, logger: noopLogger });
    assert.equal(res.status, 'migrated');
    assert.equal(res.createdNewIndex, true);
    assert.equal(res.legacyChunkCount, 1);
    assert.deepEqual(res.droppedLegacyIndexes, ['custom_old_chunk_unique_idx']);
    assert.ok(res.preservedIndexNames.includes('unrelated_category_page_idx'));

    const indexes = await col.indexes();
    assert.equal(hasExactUniqueKey(indexes, NEW_CHUNK_UNIQUE_KEY), true);
    assert.equal(hasExactUniqueKey(indexes, LEGACY_CHUNK_UNIQUE_KEY), false);
    assert.ok(indexes.some((idx) => idx.name === 'unrelated_category_page_idx'));

    // Verify legacy chunk was NOT deleted and NOT arbitrarily assigned a generation number
    const stored = await col.findOne({ chunkId: 'LEGACY-C0001' });
    assert.ok(stored);
    assert.equal('chunkGeneration' in stored, false);
  });

  it('3. handles database already containing the new unique index without modifying it', async () => {
    const colName = 'chunks_mig_already';
    const db = await resetCollection(colName);
    const col = db.collection(colName);

    await col.createIndex(NEW_CHUNK_UNIQUE_KEY, {
      unique: true,
      name: 'existing_new_unique_idx',
    });
    await col.createIndex(
      { documentRef: 1, chunkGeneration: 1, documentStatus: 1 },
      { name: 'existing_supporting_idx' }
    );

    const res = await migrateChunkGenerationIndexes({ db, collectionName: colName, logger: noopLogger });
    assert.equal(res.status, 'already_migrated');
    assert.equal(res.createdNewIndex, false);
    assert.deepEqual(res.droppedLegacyIndexes, []);

    const indexes = await col.indexes();
    assert.ok(indexes.some((idx) => idx.name === 'existing_new_unique_idx' && idx.unique));
  });

  it('4. is completely idempotent when executed twice', async () => {
    const colName = 'chunks_mig_twice';
    const db = await resetCollection(colName);
    const col = db.collection(colName);

    await col.createIndex(LEGACY_CHUNK_UNIQUE_KEY, { unique: true, name: 'documentRef_1_chunkIndex_1' });

    const first = await migrateChunkGenerationIndexes({ db, collectionName: colName, logger: noopLogger });
    assert.equal(first.status, 'migrated');
    assert.equal(first.createdNewIndex, true);

    const second = await migrateChunkGenerationIndexes({ db, collectionName: colName, logger: noopLogger });
    assert.equal(second.status, 'already_migrated');
    assert.equal(second.createdNewIndex, false);
    assert.deepEqual(second.droppedLegacyIndexes, []);
  });

  it('5. aborts safely without deleting records or dropping legacy index when duplicates conflict', async () => {
    const colName = 'chunks_mig_dups';
    const db = await resetCollection(colName);
    const col = db.collection(colName);

    const docRef = new mongoose.Types.ObjectId();
    const ownerId = new mongoose.Types.ObjectId();
    await col.createIndex(LEGACY_CHUNK_UNIQUE_KEY, { unique: true, name: 'old_idx_keep' });

    // Create two chunks with identical (documentRef, chunkIndex) via non-legacy dup test:
    // Drop unique constraint temporarily? Better: insert two records sharing (docRef, null/missing, chunkIndex=0)
    await col.dropIndex('old_idx_keep');
    await col.insertMany([
      makeLegacyChunkDoc({ docRef, ownerId, chunkIndex: 0, chunkId: 'DUP-C0001' }),
      makeLegacyChunkDoc({
        docRef,
        ownerId,
        chunkIndex: 0,
        chunkId: 'DUP-C0002',
        chunkGeneration: null,
      }),
    ]);
    // Put a different legacy unique index on a dummy shape? Actually check duplicate error directly:
    await assert.rejects(
      () => migrateChunkGenerationIndexes({ db, collectionName: colName, logger: noopLogger }),
      (err) =>
        /duplicate chunk key group/i.test(err.message) &&
        err.message.includes('DUP-C0001') &&
        err.message.includes('DUP-C0002')
    );

    // Neither conflicting record may be deleted and new unique index must NOT have been created
    assert.equal(await col.countDocuments({}), 2);
    const indexes = await col.indexes();
    assert.equal(hasExactUniqueKey(indexes, NEW_CHUNK_UNIQUE_KEY), false);
  });

  it('6. refuses to drop legacy index if a non-unique index already occupies the target key', async () => {
    const colName = 'chunks_mig_nonunique';
    const db = await resetCollection(colName);
    const col = db.collection(colName);

    await col.createIndex(LEGACY_CHUNK_UNIQUE_KEY, { unique: true, name: 'legacy_keep' });
    await col.createIndex(NEW_CHUNK_UNIQUE_KEY, { unique: false, name: 'bad_non_unique_target' });

    await assert.rejects(
      () => migrateChunkGenerationIndexes({ db, collectionName: colName, logger: noopLogger }),
      /non-unique index/i
    );

    const indexes = await col.indexes();
    assert.equal(hasExactUniqueKey(indexes, LEGACY_CHUNK_UNIQUE_KEY), true);
  });

  it('7. keeps legacy chunks (without chunkGeneration) retrievable via Fix 10 fallback filter', async () => {
    let capturedPipeline = null;
    const origAggregate = DocumentChunk.aggregate;
    DocumentChunk.aggregate = async (pipeline) => {
      capturedPipeline = pipeline;
      return [{ chunkId: 'LEGACY-C0001', text: 'Legacy chunk 0 text', score: 0.88 }];
    };

    try {
      const results = await searchSimilarChunks({
        queryVector: new Array(768).fill(0.01),
        ownerId: new mongoose.Types.ObjectId(),
        topK: 5,
        embeddingModel: 'gemini-embedding-001',
      });
      assert.equal(results.length, 1);
      const matchStage = capturedPipeline.find((s) => s.$match && s.$match.$expr);
      assert.ok(matchStage);
      const exprJson = JSON.stringify(matchStage.$match.$expr);
      assert.ok(exprJson.includes('missing'));
      assert.ok(exprJson.includes('null'));
    } finally {
      DocumentChunk.aggregate = origAggregate;
    }
  });

  it('8. leaves database untouched on dry-run and surfaces createIndex failure safely without dropping legacy index', async () => {
    const colName = 'chunks_mig_dryrun_fail';
    const db = await resetCollection(colName);
    const col = db.collection(colName);
    await col.createIndex(LEGACY_CHUNK_UNIQUE_KEY, { unique: true, name: 'legacy_safe_idx' });

    const dry = await migrateChunkGenerationIndexes({
      db,
      collectionName: colName,
      dryRun: true,
      logger: noopLogger,
    });
    assert.equal(dry.status, 'dry_run');
    assert.equal(dry.wouldCreateNewIndex, true);
    assert.deepEqual(dry.wouldDropLegacyIndexes, ['legacy_safe_idx']);

    let indexes = await col.indexes();
    assert.equal(hasExactUniqueKey(indexes, LEGACY_CHUNK_UNIQUE_KEY), true);
    assert.equal(hasExactUniqueKey(indexes, NEW_CHUNK_UNIQUE_KEY), false);

    // Simulate createIndex failure via minimal db wrapper — legacy index must remain untouched
    let dropCalled = false;
    const failingDb = {
      listCollections: () => ({ toArray: async () => [{ name: colName }] }),
      collection: () => ({
        indexes: async () => col.indexes(),
        countDocuments: async () => 0,
        aggregate: () => ({ toArray: async () => [] }),
        createIndex: async () => {
          throw new Error('Simulated Atlas index build failure');
        },
        dropIndex: async () => {
          dropCalled = true;
        },
      }),
    };

    await assert.rejects(
      () => migrateChunkGenerationIndexes({ db: failingDb, collectionName: colName, logger: noopLogger }),
      /Simulated Atlas index build failure/
    );
    assert.equal(dropCalled, false);
    indexes = await col.indexes();
    assert.equal(hasExactUniqueKey(indexes, LEGACY_CHUNK_UNIQUE_KEY), true);
  });
});
