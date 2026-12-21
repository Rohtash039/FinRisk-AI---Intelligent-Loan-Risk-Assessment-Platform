import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { PDFDocument, StandardFonts } from 'pdf-lib';

process.env.NODE_ENV = 'test';
process.env.MONGODB_DB_NAME = 'finrisk_ai_test_gridfs_cleanup';

const buildValidPdf = async (label = 'FinRisk Policy') => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([612, 792]);
  page.drawText(`${label} - Underwriting Standards and Credit Risk Guidelines.`, { x: 50, y: 740, size: 12, font });
  page.drawText('Minimum credit score is 650 and maximum allowable debt-to-income ratio is 42 percent.', { x: 50, y: 710, size: 10, font });
  page.drawText('Applicants requesting amounts above $25,000 must demonstrate six months of liquidity reserves.', { x: 50, y: 690, size: 10, font });
  return Buffer.from(await pdf.save());
};

const makeStubEmbeddingService = (dim = 768) => ({
  model: 'stub-embedding-test',
  dimension: dim,
  embedDocumentChunks: async (chunks) => chunks.map(() => new Array(dim).fill(0.01)),
  embedQuery: async () => new Array(dim).fill(0.01),
});

const captureConsoleError = async (fn) => {
  const original = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args.join(' '));
  try {
    await fn();
  } finally {
    console.error = original;
  }
  return logged;
};

const gridFsFileExists = async (bucketName, fileId) => {
  const files = await mongoose.connection.db
    .collection(`${bucketName}.files`)
    .find({ _id: new mongoose.Types.ObjectId(fileId) })
    .toArray();
  return files.length > 0;
};

describe('GridFS Orphan-File Cleanup — RAG Knowledge Base & Reports', () => {
  let connectDatabase;
  let disconnectDatabase;
  let User;
  let LoanApplication;
  let RiskAssessment;
  let uploadAndIngestDocument;
  let uploadPdfToGridFs;
  let deletePdfFromGridFs;
  let generateRiskAssessmentReport;
  let generateCreditMemoReport;
  let uploadReportBufferToGridFs;
  let deleteReportFromGridFs;
  let env;

  let testUser;
  let testApp;
  let testAssessment;
  let unrelatedRagFileId;
  let unrelatedReportFileId;

  before(async () => {
    const dbMod = await import('../src/config/database.js');
    connectDatabase = dbMod.connectDatabase;
    disconnectDatabase = dbMod.disconnectDatabase;

    const envMod = await import('../src/config/env.js');
    env = envMod.env;

    const modelsMod = await import('../src/models/index.js');
    User = modelsMod.User;
    LoanApplication = modelsMod.LoanApplication;
    RiskAssessment = modelsMod.RiskAssessment;

    const ragMod = await import('../src/services/rag/documentIngestionService.js');
    uploadAndIngestDocument = ragMod.uploadAndIngestDocument;

    const ragStorage = await import('../src/services/rag/gridFsStorage.js');
    uploadPdfToGridFs = ragStorage.uploadPdfToGridFs;
    deletePdfFromGridFs = ragStorage.deletePdfFromGridFs;

    const reportMod = await import('../src/services/reports/reportService.js');
    generateRiskAssessmentReport = reportMod.generateRiskAssessmentReport;
    generateCreditMemoReport = reportMod.generateCreditMemoReport;

    const reportStorage = await import('../src/services/reports/reportGridFs.js');
    uploadReportBufferToGridFs = reportStorage.uploadReportBufferToGridFs;
    deleteReportFromGridFs = reportStorage.deleteReportFromGridFs;

    await connectDatabase();
    await mongoose.connection.db.dropDatabase();

    testUser = await User.create({
      fullName: 'Cleanup Audit Analyst',
      email: 'cleanup.audit@finrisk.test',
      password: 'StrongPassword123!',
      role: 'analyst',
    });

    testApp = await LoanApplication.create({
      applicationId: 'FR-2026-000801',
      applicant: {
        fullName: 'Cleanup Test Borrower',
        email: 'cleanup.borrower@example.com',
        phoneNumber: '+15551230000',
      },
      employment: {
        employmentType: 'salaried',
        employerName: 'Acme Test',
        employmentYears: 4,
      },
      financial: {
        annualIncome: 80000,
        monthlyIncome: 6666,
        existingDebt: 10000,
        monthlyDebtPayment: 500,
      },
      loan: {
        requestedLoanAmount: 20000,
        loanPurpose: 'home',
        loanTermMonths: 60,
      },
      credit: {
        creditScore: 690,
        creditHistoryYears: 6,
        previousDefaults: 0,
        latePayments: 0,
      },
      status: 'pending_review',
      createdBy: testUser._id,
    });

    testAssessment = await RiskAssessment.create({
      applicationRef: testApp._id,
      applicationId: testApp.applicationId,
      assessmentNumber: 1,
      assessedBy: testUser._id,
      applicationOwnerId: testUser._id,
      modelName: 'xgboost',
      modelVersion: 'v1.0.0',
      defaultProbability: 0.21,
      prediction: 0,
      riskLabel: 'low_risk',
      decisionThreshold: 0.2252,
      featureSnapshot: {
        requestedLoanAmount: 20000,
        loanTermMonths: 60,
        annualIncome: 80000,
        debtToIncomeRatio: 0.075,
        employmentYears: 4,
        creditScore: 690,
        creditHistoryYears: 6,
        latePayments: 0,
        loanPurpose: 'home',
      },
      explanation: {
        method: 'TreeSHAP',
        explanationSpace: 'log_odds_uncalibrated_xgboost',
        calibrationApplied: true,
        calibrationNote: 'Uncalibrated log-odds explanation.',
        baseValue: 0.001883,
        shapSum: -0.25,
        uncalibratedMargin: -0.248117,
        uncalibratedProbability: 0.4383,
        additivityError: 1e-7,
        rawEncodedFeatureCount: 14,
        contributions: [],
        topRiskIncreasing: [],
        topRiskDecreasing: [],
      },
      status: 'completed',
      assessedAt: new Date(),
    });

    // Seed unrelated existing GridFS files to verify cleanup NEVER touches them
    const unrelatedBuf = await buildValidPdf('Unrelated Existing File');
    unrelatedRagFileId = await uploadPdfToGridFs({
      buffer: unrelatedBuf,
      documentId: 'KD-2026-999999',
      ownerId: testUser._id,
      safeFilename: 'unrelated.pdf',
    });
    unrelatedReportFileId = await uploadReportBufferToGridFs({
      buffer: unrelatedBuf,
      reportId: 'RP-2026-999999',
      ownerId: testUser._id,
      filename: 'unrelated_report.pdf',
    });
  });

  after(async () => {
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.db.dropDatabase();
    }
    await disconnectDatabase();
  });

  it('RAG: keeps GridFS file stored when KnowledgeDocument creation succeeds', async () => {
    const buf = await buildValidPdf('RAG Success Case');
    let uploadedId = null;
    let deleteCalled = false;

    const result = await uploadAndIngestDocument({
      file: { originalname: 'rag_ok.pdf', mimetype: 'application/pdf', buffer: buf, size: buf.length },
      title: 'RAG Success Case',
      category: 'loan_policy',
      user: testUser,
      embeddingService: makeStubEmbeddingService(),
      uploadPdfFn: async (args) => {
        uploadedId = await uploadPdfToGridFs(args);
        return uploadedId;
      },
      deletePdfFn: async (id) => {
        deleteCalled = true;
        return deletePdfFromGridFs(id);
      },
    });

    assert.equal(deleteCalled, false);
    assert.equal(result.document.status, 'ready');
    assert.equal(await gridFsFileExists(env.ragGridFsBucket, uploadedId), true);
    assert.equal(await gridFsFileExists(env.ragGridFsBucket, unrelatedRagFileId), true);
  });

  it('RAG: deletes newly uploaded GridFS file when KnowledgeDocument.create fails without touching unrelated file', async () => {
    const buf = await buildValidPdf('RAG Metadata Failure Case');
    let uploadedId = null;
    const originalError = new Error('Simulated KnowledgeDocument.create failure');

    await assert.rejects(
      () =>
        uploadAndIngestDocument({
          file: { originalname: 'rag_fail.pdf', mimetype: 'application/pdf', buffer: buf, size: buf.length },
          title: 'RAG Failure Case',
          category: 'loan_policy',
          user: testUser,
          embeddingService: makeStubEmbeddingService(),
          uploadPdfFn: async (args) => {
            uploadedId = await uploadPdfToGridFs(args);
            return uploadedId;
          },
          createDocumentFn: async () => {
            throw originalError;
          },
        }),
      (err) => err === originalError
    );

    assert.ok(uploadedId, 'Expected GridFS upload to have succeeded before metadata failure');
    assert.equal(await gridFsFileExists(env.ragGridFsBucket, uploadedId), false);
    assert.equal(await gridFsFileExists(env.ragGridFsBucket, unrelatedRagFileId), true);
  });

  it('RAG: preserves original error and logs safely when GridFS cleanup itself fails', async () => {
    const buf = await buildValidPdf('RAG Cleanup Failure Case');
    let uploadedId = null;
    const originalError = new Error('Primary metadata write error');

    const logs = await captureConsoleError(async () => {
      await assert.rejects(
        () =>
          uploadAndIngestDocument({
            file: { originalname: 'rag_cleanup_fail.pdf', mimetype: 'application/pdf', buffer: buf, size: buf.length },
            title: 'RAG Cleanup Failure Case',
            category: 'loan_policy',
            user: testUser,
            embeddingService: makeStubEmbeddingService(),
            uploadPdfFn: async (args) => {
              uploadedId = await uploadPdfToGridFs(args);
              return uploadedId;
            },
            createDocumentFn: async () => {
              throw originalError;
            },
            deletePdfFn: async () => {
              throw new Error('Simulated GridFS delete error');
            },
          }),
        (err) => err === originalError
      );
    });

    assert.ok(logs.some((line) => line.includes('gridfs_orphan_cleanup_failed')));
    assert.equal(await gridFsFileExists(env.ragGridFsBucket, unrelatedRagFileId), true);
    // Clean up our deliberately un-deleted test file
    if (uploadedId) await deletePdfFromGridFs(uploadedId);
  });

  it('Reports (Assessment PDF): deletes newly uploaded GridFS file when Report.create fails', async () => {
    let uploadedId = null;
    const originalError = new Error('Simulated Report.create failure');

    await assert.rejects(
      () =>
        generateRiskAssessmentReport({
          assessmentId: testAssessment._id.toString(),
          user: testUser,
          uploadReportFn: async (args) => {
            uploadedId = await uploadReportBufferToGridFs(args);
            return uploadedId;
          },
          createReportFn: async () => {
            throw originalError;
          },
        }),
      (err) => err === originalError
    );

    assert.ok(uploadedId);
    assert.equal(await gridFsFileExists('compliance_reports', uploadedId), false);
    assert.equal(await gridFsFileExists('compliance_reports', unrelatedReportFileId), true);
  });

  it('Reports (Credit Memo PDF): deletes newly uploaded GridFS file when Report.create fails', async () => {
    let uploadedId = null;
    const originalError = new Error('Simulated CreditMemo Report.create failure');

    await assert.rejects(
      () =>
        generateCreditMemoReport({
          applicationId: testApp._id.toString(),
          includePolicyEvidence: false,
          user: testUser,
          uploadReportFn: async (args) => {
            uploadedId = await uploadReportBufferToGridFs(args);
            return uploadedId;
          },
          createReportFn: async () => {
            throw originalError;
          },
        }),
      (err) => err === originalError
    );

    assert.ok(uploadedId);
    assert.equal(await gridFsFileExists('compliance_reports', uploadedId), false);
    assert.equal(await gridFsFileExists('compliance_reports', unrelatedReportFileId), true);
  });

  it('Reports: preserves original error and logs safely when GridFS cleanup itself fails', async () => {
    let uploadedId = null;
    const originalError = new Error('Primary Report metadata write error');

    const logs = await captureConsoleError(async () => {
      await assert.rejects(
        () =>
          generateRiskAssessmentReport({
            assessmentId: testAssessment._id.toString(),
            user: testUser,
            uploadReportFn: async (args) => {
              uploadedId = await uploadReportBufferToGridFs(args);
              return uploadedId;
            },
            createReportFn: async () => {
              throw originalError;
            },
            deleteReportFileFn: async () => {
              throw new Error('Simulated compliance_reports delete error');
            },
          }),
        (err) => err === originalError
      );
    });

    assert.ok(logs.some((line) => line.includes('gridfs_orphan_cleanup_failed')));
    assert.equal(await gridFsFileExists('compliance_reports', unrelatedReportFileId), true);
    if (uploadedId) await deleteReportFromGridFs(uploadedId);
  });

  it('Reports: keeps GridFS file stored when Report.create succeeds', async () => {
    let uploadedId = null;
    let deleteCalled = false;

    const report = await generateRiskAssessmentReport({
      assessmentId: testAssessment._id.toString(),
      user: testUser,
      uploadReportFn: async (args) => {
        uploadedId = await uploadReportBufferToGridFs(args);
        return uploadedId;
      },
      deleteReportFileFn: async (id) => {
        deleteCalled = true;
        return deleteReportFromGridFs(id);
      },
    });

    assert.equal(deleteCalled, false);
    assert.ok(report.reportId.startsWith('RP-'));
    assert.equal(await gridFsFileExists('compliance_reports', uploadedId), true);
    assert.equal(await gridFsFileExists('compliance_reports', unrelatedReportFileId), true);
  });
});
