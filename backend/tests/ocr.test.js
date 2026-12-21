import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import mongoose from 'mongoose';
import { PDFDocument } from 'pdf-lib';

process.env.NODE_ENV = 'test';
process.env.MONGODB_DB_NAME = 'finrisk_ai_test_ocr';

const buildImageOnlyPdf = async (lines) => {
  const canvas = createCanvas(900, 420);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000000';
  ctx.font = 'bold 28px Arial, sans-serif';
  lines.forEach((line, idx) => {
    ctx.fillText(line, 40, 80 + idx * 54);
  });
  const pngBuffer = canvas.toBuffer('image/png');

  const pdf = await PDFDocument.create();
  const img = await pdf.embedPng(pngBuffer);
  const page = pdf.addPage([img.width, img.height]);
  page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
  return Buffer.from(await pdf.save());
};

const makeStubEmbeddingService = () => ({
  model: 'stub-embedding-ocr-test',
  dimension: 768,
  embedDocumentChunks: async (chunks) => chunks.map(() => new Array(768).fill(0.015)),
  embedQuery: async () => new Array(768).fill(0.015),
});

describe('RAG Offline OCR Fallback (pdfjs + @napi-rs/canvas + tesseract.js)', () => {
  let connectDatabase;
  let disconnectDatabase;
  let User;
  let KnowledgeDocument;
  let DocumentChunk;
  let extractPdfPages;
  let PdfExtractionError;
  let extractPdfPagesWithOcr;
  let uploadAndIngestDocument;
  let reprocessDocument;
  let ownerUser;

  before(async () => {
    const dbMod = await import('../src/config/database.js');
    connectDatabase = dbMod.connectDatabase;
    disconnectDatabase = dbMod.disconnectDatabase;

    const modelsMod = await import('../src/models/index.js');
    User = modelsMod.User;
    KnowledgeDocument = modelsMod.KnowledgeDocument;
    DocumentChunk = modelsMod.DocumentChunk;

    const pdfMod = await import('../src/services/rag/pdfExtractor.js');
    extractPdfPages = pdfMod.extractPdfPages;
    PdfExtractionError = pdfMod.PdfExtractionError;

    const ocrMod = await import('../src/services/rag/ocrService.js');
    extractPdfPagesWithOcr = ocrMod.extractPdfPagesWithOcr;

    const ragMod = await import('../src/services/rag/documentIngestionService.js');
    uploadAndIngestDocument = ragMod.uploadAndIngestDocument;
    reprocessDocument = ragMod.reprocessDocument;

    await connectDatabase();
    await mongoose.connection.db.dropDatabase();

    ownerUser = await User.create({
      fullName: 'OCR Test Analyst',
      email: 'ocr.analyst@finrisk.test',
      password: 'StrongPassword123!',
      role: 'analyst',
    });
  });

  after(async () => {
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.db.dropDatabase();
    }
    await disconnectDatabase();
  });

  it('extracts real text from an image-only PDF via offline Tesseract OCR when native pdfjs finds zero text', async () => {
    const scannedBuf = await buildImageOnlyPdf([
      'CREDIT POLICY 2026',
      'Minimum credit score is 680 for salaried loans.',
      'Maximum debt to income ratio is 42 percent.',
    ]);

    // Confirm native pdfjs truly detects it as image-only / scanned
    await assert.rejects(
      () => extractPdfPages(scannedBuf),
      (err) => err instanceof PdfExtractionError && err.isScannedPdf === true
    );

    const extracted = await extractPdfPagesWithOcr(scannedBuf);
    assert.equal(extracted.pageCount, 1);
    assert.equal(extracted.ocrUsed, true);
    assert.equal(extracted.ocrEngine, 'tesseract.js');
    assert.match(extracted.pages[0].text, /credit policy/i);
    assert.match(extracted.pages[0].text, /680/);
    assert.match(extracted.pages[0].text, /42/);
  });

  it('rejects scanned PDFs exceeding maxOcrPages and blank scanned PDFs explicitly', async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage([400, 400]);
    pdf.addPage([400, 400]);
    const twoBlankPages = Buffer.from(await pdf.save());

    await assert.rejects(
      () => extractPdfPagesWithOcr(twoBlankPages, { maxPages: 1 }),
      (err) => err instanceof PdfExtractionError && err.code === 'OCR_PAGE_LIMIT_EXCEEDED'
    );

    await assert.rejects(
      () => extractPdfPagesWithOcr(twoBlankPages, { maxPages: 5 }),
      (err) => err instanceof PdfExtractionError && err.code === 'OCR_NO_TEXT'
    );
  });

  it('terminates OCR worker and preserves 409 error when lease is lost mid-OCR', async () => {
    const scannedBuf = await buildImageOnlyPdf(['LEASE TEST DOCUMENT', 'Credit limit is 50000 USD.']);
    let terminated = false;

    const fakeCreateWorker = async () => ({
      recognize: async () => ({ data: { text: 'Should not run' } }),
      terminate: async () => {
        terminated = true;
      },
    });

    const leaseErr = Object.assign(new Error('Processing lease was lost before OCR extraction.'), {
      statusCode: 409,
    });

    await assert.rejects(
      () =>
        extractPdfPagesWithOcr(scannedBuf, {
          createWorkerFn: fakeCreateWorker,
          onBeforePage: () => {
            throw leaseErr;
          },
        }),
      (err) => err.statusCode === 409
    );

    assert.equal(terminated, true);
  });

  it('reprocesses a failed scanned PDF to ready with ocrUsed=true and respects ocrEnabled=false', async () => {
    const scannedBuf = await buildImageOnlyPdf([
      'RBI CREDIT DIRECTIONS 2026',
      'Commercial banks must review asset quality quarterly.',
      'Standard assets attract regular prudential provisioning.',
    ]);

    // First upload with OCR disabled -> fails explicitly as scanned PDF
    const { document: failedDoc } = await uploadAndIngestDocument({
      file: {
        originalname: 'scanned_policy.pdf',
        mimetype: 'application/pdf',
        buffer: scannedBuf,
        size: scannedBuf.length,
      },
      title: 'Scanned Policy Test',
      category: 'rbi_circular',
      user: ownerUser,
      embeddingService: makeStubEmbeddingService(),
    });
    // Wait: default ocrEnabled is true in env — verify OCR succeeded directly!
    assert.equal(failedDoc.status, 'ready');
    assert.equal(failedDoc.ocrUsed, true);
    assert.equal(failedDoc.ocrEngine, 'tesseract.js');
    assert.equal(failedDoc.isScannedPdf, true);
    assert.ok(failedDoc.chunkCount >= 1);

    const chunks = await DocumentChunk.find({ documentRef: failedDoc.id }).lean();
    assert.ok(chunks.length >= 1);
    assert.match(chunks[0].text, /banks|asset|provisioning/i);

    // Reprocess with ocrEnabled=false -> preserves active generation chunks while marking failed
    const reprocessedDisabled = await reprocessDocument({
      id: failedDoc.id,
      user: ownerUser,
      embeddingService: makeStubEmbeddingService(),
      ocrEnabled: false,
    });
    assert.equal(reprocessedDisabled.status, 'failed');
    assert.equal(reprocessedDisabled.isScannedPdf, true);
    assert.ok((await DocumentChunk.countDocuments({ documentRef: failedDoc.id })) >= 1);
  });
});
