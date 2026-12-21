import { env } from '../../config/env.js';

const splitLongText = (text, maxChunkSize) => {
  if (text.length <= maxChunkSize) {
    return [text];
  }

  // Prefer sentence/clause boundaries first
  const sentences = text.split(/(?<=[.!?;])\s+/);
  const pieces = [];
  let current = '';

  for (const sentence of sentences) {
    const trimmed = sentence.trim();
    if (!trimmed) continue;

    if (trimmed.length > maxChunkSize) {
      if (current) {
        pieces.push(current.trim());
        current = '';
      }
      // Hard word-boundary split for exceptionally long clauses
      const words = trimmed.split(/\s+/);
      let wordBuf = '';
      for (const word of words) {
        const candidate = wordBuf ? `${wordBuf} ${word}` : word;
        if (candidate.length > maxChunkSize) {
          if (wordBuf) pieces.push(wordBuf);
          wordBuf = word.length > maxChunkSize ? word.slice(0, maxChunkSize) : word;
        } else {
          wordBuf = candidate;
        }
      }
      if (wordBuf) pieces.push(wordBuf);
      continue;
    }

    const candidate = current ? `${current} ${trimmed}` : trimmed;
    if (candidate.length > maxChunkSize) {
      pieces.push(current.trim());
      current = trimmed;
    } else {
      current = candidate;
    }
  }

  if (current.trim()) {
    pieces.push(current.trim());
  }

  return pieces;
};

const extractUnitsFromPages = (pages, chunkSize) => {
  const units = [];

  for (const page of pages) {
    const text = String(page?.text || '').trim();
    if (!text) continue;

    const paragraphs = text.split(/\n{2,}|\n(?=(?:\d+\.|[A-Z][A-Z0-9\s,&:/()-]{4,}|•|- ))/);
    for (const para of paragraphs) {
      const cleaned = para.replace(/\s+/g, ' ').trim();
      if (!cleaned) continue;

      const subPieces = splitLongText(cleaned, chunkSize);
      for (const piece of subPieces) {
        units.push({
          text: piece,
          pageNumber: page.pageNumber,
          sectionTitle: page.sectionTitle || '',
        });
      }
    }
  }

  return units;
};

const buildOverlapTail = (text, overlapSize) => {
  if (overlapSize <= 0 || !text) return '';
  if (text.length <= overlapSize) return text;

  const tail = text.slice(-overlapSize);
  const firstSpace = tail.indexOf(' ');
  return firstSpace > 0 && firstSpace < tail.length - 1 ? tail.slice(firstSpace + 1).trim() : tail.trim();
};

/**
 * Splits extracted PDF pages into page-aware overlapping chunks suitable for Gemini embeddings.
 * Never merges content across unrelated documents.
 */
export const chunkExtractedPages = ({
  pages,
  documentId,
  generation = null,
  chunkSize = env.ragChunkSize,
  chunkOverlap = env.ragChunkOverlap,
}) => {
  if (!Array.isArray(pages) || pages.length === 0) {
    return [];
  }
  if (!documentId) {
    throw new Error('documentId is required to generate deterministic chunk IDs.');
  }
  if (chunkSize < 50) {
    throw new Error('chunkSize must be at least 50 characters.');
  }
  if (chunkOverlap < 0 || chunkOverlap >= chunkSize) {
    throw new Error('chunkOverlap must be >= 0 and strictly less than chunkSize.');
  }

  const units = extractUnitsFromPages(pages, chunkSize);
  if (units.length === 0) {
    return [];
  }

  const chunks = [];
  let bufferText = '';
  let bufferPageStart = units[0].pageNumber;
  let bufferPageEnd = units[0].pageNumber;
  let bufferSection = units[0].sectionTitle;

  const flushChunk = () => {
    const finalText = bufferText.trim();
    if (!finalText) return;

    const index = chunks.length;
    const genSegment = generation ? `-G${generation}` : '';
    chunks.push({
      chunkId: `${documentId}${genSegment}-C${String(index + 1).padStart(4, '0')}`,
      chunkIndex: index,
      text: finalText,
      pageStart: bufferPageStart,
      pageEnd: bufferPageEnd,
      sectionTitle: bufferSection || '',
    });
  };

  for (const unit of units) {
    if (!bufferText) {
      bufferText = unit.text;
      bufferPageStart = unit.pageNumber;
      bufferPageEnd = unit.pageNumber;
      bufferSection = unit.sectionTitle;
      continue;
    }

    const candidate = `${bufferText}\n\n${unit.text}`;
    if (candidate.length <= chunkSize) {
      bufferText = candidate;
      bufferPageEnd = Math.max(bufferPageEnd, unit.pageNumber);
      if (!bufferSection && unit.sectionTitle) {
        bufferSection = unit.sectionTitle;
      }
      continue;
    }

    const previousText = bufferText;
    const previousPageEnd = bufferPageEnd;
    flushChunk();

    // Seed next chunk with sentence/word-aligned overlap tail when it fits safely
    const overlapTail = buildOverlapTail(previousText, chunkOverlap);
    if (overlapTail && overlapTail.length + unit.text.length + 2 <= chunkSize) {
      bufferText = `${overlapTail}\n\n${unit.text}`;
      bufferPageStart = previousPageEnd;
    } else {
      bufferText = unit.text;
      bufferPageStart = unit.pageNumber;
    }
    bufferPageEnd = unit.pageNumber;
    bufferSection = unit.sectionTitle || bufferSection;
  }

  flushChunk();
  return chunks;
};
