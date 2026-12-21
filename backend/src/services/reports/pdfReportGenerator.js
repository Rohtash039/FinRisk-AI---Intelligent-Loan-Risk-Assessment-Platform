import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const COLORS = {
  navy: rgb(0.06, 0.09, 0.16),
  cobalt: rgb(0.1, 0.39, 0.97),
  slate: rgb(0.32, 0.38, 0.46),
  muted: rgb(0.52, 0.57, 0.65),
  border: rgb(0.86, 0.89, 0.93),
  panelBg: rgb(0.96, 0.97, 0.99),
  warnBg: rgb(1.0, 0.97, 0.9),
  warnBorder: rgb(0.92, 0.72, 0.3),
  red: rgb(0.75, 0.16, 0.16),
  green: rgb(0.08, 0.49, 0.32),
  white: rgb(1, 1, 1),
};

const PAGE_W = 595.28; // A4
const PAGE_H = 841.89;
const MARGIN = 44;
const CONTENT_W = PAGE_W - MARGIN * 2;

const formatModelLabel = (name, version) => {
  const ver = String(version || '').trim();
  const normalizedVer = ver.startsWith('v') ? ver : ver ? `v${ver}` : '';
  return `${name || 'xgboost'} ${normalizedVer}`.trim();
};

const safeText = (value) =>
  String(value ?? '')
    .replace(/[^\x20-\x7E\n]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const formatCurrency = (val) => {
  const num = Number(val);
  if (!Number.isFinite(num)) return 'N/A';
  return `$${num.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
};

const formatPct = (val) => {
  const num = Number(val);
  if (!Number.isFinite(num)) return 'N/A';
  return `${(num * 100).toFixed(2)}%`;
};

const wrapLines = (text, font, size, maxWidth) => {
  const cleaned = safeText(text);
  if (!cleaned) return [''];
  const words = cleaned.split(' ');
  const lines = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      // Hard-break unusually long tokens
      if (font.widthOfTextAtSize(word, size) > maxWidth) {
        let slice = '';
        for (const ch of word) {
          if (font.widthOfTextAtSize(slice + ch, size) <= maxWidth) {
            slice += ch;
          } else {
            if (slice) lines.push(slice);
            slice = ch;
          }
        }
        current = slice;
      } else {
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
};

class PdfCanvas {
  constructor(pdfDoc, fontRegular, fontBold, { reportId, headerTitle }) {
    this.doc = pdfDoc;
    this.regular = fontRegular;
    this.bold = fontBold;
    this.reportId = reportId;
    this.headerTitle = headerTitle;
    this.pages = [];
    this.page = null;
    this.y = 0;
    this.addPage();
  }

  addPage() {
    const page = this.doc.addPage([PAGE_W, PAGE_H]);
    this.pages.push(page);
    this.page = page;

    // Top brand bar
    page.drawRectangle({
      x: 0,
      y: PAGE_H - 58,
      width: PAGE_W,
      height: 58,
      color: COLORS.navy,
    });
    page.drawRectangle({
      x: 0,
      y: PAGE_H - 61,
      width: PAGE_W,
      height: 3,
      color: COLORS.cobalt,
    });
    page.drawText('FINRISK AI', {
      x: MARGIN,
      y: PAGE_H - 30,
      size: 13,
      font: this.bold,
      color: COLORS.white,
    });
    page.drawText(safeText(this.headerTitle), {
      x: MARGIN,
      y: PAGE_H - 46,
      size: 9,
      font: this.regular,
      color: rgb(0.76, 0.82, 0.92),
    });
    const idLabel = `Report ID: ${safeText(this.reportId)}`;
    const idWidth = this.regular.widthOfTextAtSize(idLabel, 8.5);
    page.drawText(idLabel, {
      x: PAGE_W - MARGIN - idWidth,
      y: PAGE_H - 35,
      size: 8.5,
      font: this.regular,
      color: COLORS.white,
    });

    this.y = PAGE_H - 82;
  }

  ensureSpace(heightNeeded) {
    if (this.y - heightNeeded < 52) {
      this.addPage();
    }
  }

  sectionHeading(text) {
    this.ensureSpace(34);
    this.y -= 6;
    this.page.drawText(safeText(text).toUpperCase(), {
      x: MARGIN,
      y: this.y,
      size: 9.5,
      font: this.bold,
      color: COLORS.cobalt,
    });
    this.y -= 5;
    this.page.drawLine({
      start: { x: MARGIN, y: this.y },
      end: { x: PAGE_W - MARGIN, y: this.y },
      thickness: 0.75,
      color: COLORS.border,
    });
    this.y -= 13;
  }

  paragraph(text, { size = 8.8, color = COLORS.slate, font = this.regular, indent = 0 } = {}) {
    const lines = wrapLines(text, font, size, CONTENT_W - indent);
    const lineH = size * 1.42;
    for (const line of lines) {
      this.ensureSpace(lineH + 4);
      this.page.drawText(line, {
        x: MARGIN + indent,
        y: this.y,
        size,
        font,
        color,
      });
      this.y -= lineH;
    }
    this.y -= 4;
  }

  keyValueGrid(pairs, columns = 2) {
    const cellW = CONTENT_W / columns;
    const rowH = 29;
    const rows = Math.ceil(pairs.length / columns);

    for (let r = 0; r < rows; r += 1) {
      this.ensureSpace(rowH + 4);
      for (let c = 0; c < columns; c += 1) {
        const item = pairs[r * columns + c];
        if (!item) continue;
        const x = MARGIN + c * cellW;
        this.page.drawRectangle({
          x: x + 1,
          y: this.y - rowH + 6,
          width: cellW - 4,
          height: rowH - 3,
          color: COLORS.panelBg,
          borderColor: COLORS.border,
          borderWidth: 0.5,
        });
        this.page.drawText(safeText(item.label).toUpperCase(), {
          x: x + 8,
          y: this.y - 5,
          size: 6.7,
          font: this.bold,
          color: COLORS.muted,
        });
        this.page.drawText(safeText(item.value).slice(0, 44), {
          x: x + 8,
          y: this.y - 17,
          size: 9,
          font: this.bold,
          color: item.color || COLORS.navy,
        });
      }
      this.y -= rowH;
    }
    this.y -= 6;
  }

  calloutBox(title, body, { bg = COLORS.warnBg, border = COLORS.warnBorder, titleColor = COLORS.navy } = {}) {
    const bodyLines = wrapLines(body, this.regular, 8.2, CONTENT_W - 20);
    const boxH = 22 + bodyLines.length * 11.4 + 10;
    this.ensureSpace(boxH + 6);

    const topY = this.y;
    this.page.drawRectangle({
      x: MARGIN,
      y: topY - boxH + 8,
      width: CONTENT_W,
      height: boxH,
      color: bg,
      borderColor: border,
      borderWidth: 0.75,
    });
    this.page.drawText(safeText(title), {
      x: MARGIN + 10,
      y: topY - 7,
      size: 8.6,
      font: this.bold,
      color: titleColor,
    });
    let lineY = topY - 20;
    for (const line of bodyLines) {
      this.page.drawText(line, {
        x: MARGIN + 10,
        y: lineY,
        size: 8.2,
        font: this.regular,
        color: COLORS.slate,
      });
      lineY -= 11.4;
    }
    this.y = topY - boxH - 4;
  }

  shapTable(contributions = []) {
    if (!contributions.length) {
      this.paragraph('No TreeSHAP feature contributions recorded on this assessment.');
      return;
    }

    // Header
    this.ensureSpace(22);
    this.page.drawRectangle({
      x: MARGIN,
      y: this.y - 14,
      width: CONTENT_W,
      height: 18,
      color: COLORS.navy,
    });
    this.page.drawText('Feature', { x: MARGIN + 6, y: this.y - 9, size: 7.8, font: this.bold, color: COLORS.white });
    this.page.drawText('Value', { x: MARGIN + 205, y: this.y - 9, size: 7.8, font: this.bold, color: COLORS.white });
    this.page.drawText('Direction', { x: MARGIN + 295, y: this.y - 9, size: 7.8, font: this.bold, color: COLORS.white });
    this.page.drawText('SHAP (log-odds)', { x: MARGIN + 420, y: this.y - 9, size: 7.8, font: this.bold, color: COLORS.white });
    this.y -= 18;

    for (let i = 0; i < contributions.length; i += 1) {
      const c = contributions[i];
      this.ensureSpace(18);
      if (i % 2 === 1) {
        this.page.drawRectangle({
          x: MARGIN,
          y: this.y - 13,
          width: CONTENT_W,
          height: 16,
          color: COLORS.panelBg,
        });
      }
      const isRiskUp = c.direction === 'increases_risk';
      this.page.drawText(safeText(c.displayName || c.featureName).slice(0, 34), {
        x: MARGIN + 6,
        y: this.y - 9,
        size: 7.8,
        font: this.regular,
        color: COLORS.navy,
      });
      this.page.drawText(safeText(c.featureValue ?? 'N/A').slice(0, 16), {
        x: MARGIN + 205,
        y: this.y - 9,
        size: 7.8,
        font: this.regular,
        color: COLORS.slate,
      });
      this.page.drawText(isRiskUp ? 'Increases Risk' : 'Decreases Risk', {
        x: MARGIN + 295,
        y: this.y - 9,
        size: 7.6,
        font: this.bold,
        color: isRiskUp ? COLORS.red : COLORS.green,
      });
      const sv = Number(c.shapValue);
      this.page.drawText(Number.isFinite(sv) ? `${sv >= 0 ? '+' : ''}${sv.toFixed(6)}` : 'N/A', {
        x: MARGIN + 420,
        y: this.y - 9,
        size: 7.8,
        font: this.bold,
        color: isRiskUp ? COLORS.red : COLORS.green,
      });
      this.y -= 16;
    }
    this.y -= 8;
  }

  stampFooters(generatedIso) {
    const total = this.pages.length;
    this.pages.forEach((page, idx) => {
      page.drawLine({
        start: { x: MARGIN, y: 36 },
        end: { x: PAGE_W - MARGIN, y: 36 },
        thickness: 0.5,
        color: COLORS.border,
      });
      page.drawText(
        `CONFIDENTIAL — Authorized FinRisk AI Compliance Output | Generated ${generatedIso}`,
        { x: MARGIN, y: 24, size: 7, font: this.regular, color: COLORS.muted }
      );
      const pgLabel = `Page ${idx + 1} of ${total}`;
      const pgW = this.regular.widthOfTextAtSize(pgLabel, 7);
      page.drawText(pgLabel, {
        x: PAGE_W - MARGIN - pgW,
        y: 24,
        size: 7,
        font: this.regular,
        color: COLORS.muted,
      });
    });
  }
}

export const buildRiskAssessmentPdf = async ({
  reportId,
  application,
  assessment,
  generatedAt,
  includeApplicantDetails = true,
}) => {
  const pdfDoc = await PDFDocument.create();
  const regular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const generatedIso = new Date(generatedAt).toISOString();

  const canvas = new PdfCanvas(pdfDoc, regular, bold, {
    reportId,
    headerTitle: 'Credit Risk Assessment & TreeSHAP Explainability Report',
  });

  const isHigh = assessment.riskLabel === 'high_risk';
  const exp = assessment.explanation || {};

  canvas.sectionHeading('1. Report & Model Summary');
  canvas.keyValueGrid([
    { label: 'Application Reference', value: application.applicationId },
    { label: 'Assessment Version', value: `#${assessment.assessmentNumber}` },
    { label: 'Model Name & Version', value: formatModelLabel(assessment.modelName, assessment.modelVersion) },
    { label: 'Assessed Timestamp', value: new Date(assessment.assessedAt).toISOString() },
    {
      label: 'Calibrated Default Probability',
      value: formatPct(assessment.defaultProbability),
      color: isHigh ? COLORS.red : COLORS.green,
    },
    { label: 'Decision Threshold', value: formatPct(assessment.decisionThreshold) },
    {
      label: 'Risk Classification',
      value: isHigh ? 'HIGH RISK (Above Threshold)' : 'LOW RISK (Below Threshold)',
      color: isHigh ? COLORS.red : COLORS.green,
    },
    { label: 'Application Status', value: String(application.status || '').toUpperCase() },
  ]);

  if (includeApplicantDetails) {
    canvas.sectionHeading('2. Authorized Loan & Applicant Snapshot');
    canvas.keyValueGrid([
      { label: 'Applicant Name (Restricted)', value: application.applicant?.fullName || 'N/A' },
      { label: 'Employment Type', value: application.employment?.employmentType || 'N/A' },
      { label: 'Requested Loan Amount', value: formatCurrency(application.loan?.requestedLoanAmount) },
      { label: 'Loan Term / Purpose', value: `${application.loan?.loanTermMonths || 'N/A'} mo / ${application.loan?.loanPurpose || 'N/A'}` },
      { label: 'Annual Income', value: formatCurrency(application.financial?.annualIncome) },
      { label: 'Existing Debt / Monthly Pmt', value: `${formatCurrency(application.financial?.existingDebt)} / ${formatCurrency(application.financial?.monthlyDebtPayment)}` },
      { label: 'Credit Score', value: String(application.credit?.creditScore ?? 'N/A') },
      { label: 'Credit History / Late Pmts', value: `${application.credit?.creditHistoryYears ?? 'N/A'} yrs / ${application.credit?.latePayments ?? 0}` },
    ]);
  }

  canvas.sectionHeading('3. Calibrated Probability vs. Uncalibrated TreeSHAP');
  canvas.keyValueGrid([
    { label: 'SHAP Method & Space', value: `${exp.method || 'TreeSHAP'} (${exp.explanationSpace || 'log_odds'})` },
    { label: 'Base Log-Odds Value', value: Number(exp.baseValue ?? 0).toFixed(6) },
    { label: 'Uncalibrated Margin', value: Number(exp.uncalibratedMargin ?? 0).toFixed(6) },
    { label: 'Uncalibrated Prob. / Error', value: `${formatPct(exp.uncalibratedProbability)} (err ${Number(exp.additivityError ?? 0).toExponential(2)})` },
  ]);

  canvas.calloutBox(
    'Technical Calibration Note',
    exp.calibrationNote ||
      'Predicted defaultProbability uses Isotonic Regression calibration trained on validation data. TreeSHAP contributions are computed in the underlying uncalibrated XGBoost log-odds margin space and must NOT be interpreted as direct additive percentage-point changes in calibrated default probability.',
    { bg: COLORS.panelBg, border: COLORS.cobalt, titleColor: COLORS.cobalt }
  );

  canvas.sectionHeading('4. TreeSHAP Feature Contributions');
  const contributions = Array.isArray(exp.contributions) && exp.contributions.length > 0
    ? exp.contributions
    : [...(exp.topRiskIncreasing || []), ...(exp.topRiskDecreasing || [])];
  canvas.shapTable(contributions);

  const upFactors = (exp.topRiskIncreasing || []).map(
    (f) => `${f.displayName || f.featureName} (+${Number(f.shapValue).toFixed(4)})`
  );
  const downFactors = (exp.topRiskDecreasing || []).map(
    (f) => `${f.displayName || f.featureName} (${Number(f.shapValue).toFixed(4)})`
  );
  canvas.paragraph(
    `Top Risk-Increasing Factors: ${upFactors.length ? upFactors.join(', ') : 'None recorded'}.`,
    { size: 8.4 }
  );
  canvas.paragraph(
    `Top Risk-Reducing Factors: ${downFactors.length ? downFactors.join(', ') : 'None recorded'}.`,
    { size: 8.4 }
  );

  canvas.sectionHeading('5. Limitations & Compliance Disclaimer');
  canvas.calloutBox(
    'Decision Support Only — Not an Automated Credit Decision',
    'This report is generated strictly from a persisted FinRisk AI RiskAssessment record produced by historical LendingClub training data (xgboost v1.0.0). It does not constitute an official credit approval, rejection, legal opinion, or regulatory determination. All lending decisions require independent human underwriter review and institution-specific policy verification.'
  );

  canvas.stampFooters(generatedIso);
  return Buffer.from(await pdfDoc.save());
};

export const buildCreditMemoPdf = async ({
  reportId,
  application,
  assessment,
  policyChunks = [],
  policyRetrievalNote = '',
  generatedAt,
}) => {
  const pdfDoc = await PDFDocument.create();
  const regular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const generatedIso = new Date(generatedAt).toISOString();

  const canvas = new PdfCanvas(pdfDoc, regular, bold, {
    reportId,
    headerTitle: 'Structured Financial Credit Memo (Model + Policy Evidence + Analyst Context)',
  });

  canvas.sectionHeading('Memo Overview');
  canvas.keyValueGrid([
    { label: 'Application ID', value: application.applicationId },
    { label: 'Application Status', value: String(application.status || '').toUpperCase() },
    { label: 'Requested Amount', value: formatCurrency(application.loan?.requestedLoanAmount) },
    { label: 'Purpose / Term', value: `${application.loan?.loanPurpose || 'N/A'} / ${application.loan?.loanTermMonths || 'N/A'} months` },
    { label: 'Annual Income', value: formatCurrency(application.financial?.annualIncome) },
    { label: 'Monthly Debt / Credit Score', value: `${formatCurrency(application.financial?.monthlyDebtPayment)} / ${application.credit?.creditScore ?? 'N/A'}` },
  ]);

  canvas.sectionHeading('Section A — Model-Generated Risk Analysis (Automated ML Output)');
  if (assessment) {
    const isHigh = assessment.riskLabel === 'high_risk';
    const exp = assessment.explanation || {};
    canvas.keyValueGrid([
      { label: 'Persisted Assessment', value: `#${assessment.assessmentNumber} (${formatModelLabel(assessment.modelName, assessment.modelVersion)})` },
      { label: 'Risk Classification', value: isHigh ? 'HIGH RISK' : 'LOW RISK', color: isHigh ? COLORS.red : COLORS.green },
      { label: 'Calibrated Probability', value: formatPct(assessment.defaultProbability), color: isHigh ? COLORS.red : COLORS.green },
      { label: 'Threshold / Base Log-Odds', value: `${formatPct(assessment.decisionThreshold)} / ${Number(exp.baseValue ?? 0).toFixed(6)}` },
    ]);
    const inc = (exp.topRiskIncreasing || []).slice(0, 4).map((f) => `${f.displayName} (+${Number(f.shapValue).toFixed(4)})`);
    const dec = (exp.topRiskDecreasing || []).slice(0, 4).map((f) => `${f.displayName} (${Number(f.shapValue).toFixed(4)})`);
    canvas.paragraph(`Key risk-increasing drivers (uncalibrated TreeSHAP log-odds): ${inc.join(', ') || 'None'}.`);
    canvas.paragraph(`Key risk-reducing drivers (uncalibrated TreeSHAP log-odds): ${dec.join(', ') || 'None'}.`);
    canvas.paragraph(
      'Note: Calibrated defaultProbability uses Isotonic Regression; TreeSHAP log-odds values are not direct probability deltas.',
      { size: 7.9, color: COLORS.muted }
    );
  } else {
    canvas.calloutBox(
      'No Persisted Risk Assessment Available',
      'This loan application has no completed ML RiskAssessment record. No risk score has been fabricated. Run an assessment from the Loan Applications or Risk Assessments page to include model scoring.',
      { bg: COLORS.panelBg, border: COLORS.border, titleColor: COLORS.navy }
    );
  }

  canvas.sectionHeading('Section B — Retrieved Financial Policy Evidence (Atlas Vector Search)');
  if (policyChunks.length > 0) {
    for (const chunk of policyChunks) {
      const pageLabel =
        chunk.pageStart === chunk.pageEnd
          ? `Page ${chunk.pageStart}`
          : `Pages ${chunk.pageStart}-${chunk.pageEnd}`;
      const scoreText = typeof chunk.score === 'number' ? ` | score ${chunk.score.toFixed(4)}` : '';
      canvas.paragraph(
        `Source: ${chunk.documentTitle} (${chunk.documentId}) — ${pageLabel}${scoreText}`,
        { size: 8.5, font: bold, color: COLORS.navy }
      );
      if (chunk.sectionTitle) {
        canvas.paragraph(`Section: ${chunk.sectionTitle}`, { size: 7.8, color: COLORS.muted, indent: 8 });
      }
      canvas.paragraph(String(chunk.text || '').slice(0, 480), {
        size: 8.2,
        color: COLORS.slate,
        indent: 8,
      });
    }
  } else {
    canvas.paragraph(
      policyRetrievalNote ||
        'No financial policy evidence was attached to this credit memo (either policy retrieval was not requested or no matching authorized documents were found in MongoDB Atlas Vector Search).'
    );
  }

  canvas.sectionHeading('Section C — Analyst-Provided Information & Notes');
  const notes = String(application.analystNotes || '').trim();
  canvas.paragraph(notes || 'No analyst notes have been recorded for this application.');

  canvas.sectionHeading('Section D — Governance & Non-Decision Disclaimer');
  canvas.calloutBox(
    'Important Credit Memo Disclaimer',
    'This credit memo clearly separates automated ML outputs (Section A), retrieved institutional policy excerpts (Section B), and human analyst notes (Section C). It is prepared strictly for review and compliance documentation and does NOT represent an official credit approval, rejection, or binding commitment.'
  );

  canvas.stampFooters(generatedIso);
  return Buffer.from(await pdfDoc.save());
};
