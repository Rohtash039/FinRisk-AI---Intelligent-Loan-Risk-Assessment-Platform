import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  ConfirmDialog,
  DataTable,
  ErrorState,
  PageHeader,
} from '../components/common';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { formatApiError } from '../services/apiClient';
import {
  CATEGORY_LABELS,
  DOCUMENT_CATEGORY_OPTIONS,
  deleteKnowledgeDocumentRequest,
  getDocumentDownloadUrl,
  getKnowledgeStatusRequest,
  listKnowledgeDocumentsRequest,
  reprocessKnowledgeDocumentRequest,
  searchKnowledgeBaseRequest,
  uploadKnowledgeDocumentRequest,
} from '../services/knowledgeService';
import { formatDateTime } from '../utils/applicationConstants';

const DOC_STATUS_STYLES = {
  uploaded: 'border-slate-200 bg-slate-50 text-slate-700',
  processing: 'border-accent-border bg-accent-light text-accent',
  ready: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  failed: 'border-risk-high-border bg-risk-high-bg text-risk-high',
  deleting: 'border-amber-200 bg-amber-50 text-amber-800',
};

const formatFileSize = (bytes) => {
  if (!bytes) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

export function KnowledgeBasePage() {
  useDocumentTitle('Knowledge Base');

  const fileInputRef = useRef(null);

  const [ragStatus, setRagStatus] = useState(null);
  const [statusError, setStatusError] = useState('');

  const [documents, setDocuments] = useState([]);
  const [pagination, setPagination] = useState({
    totalRecords: 0,
    currentPage: 1,
    totalPages: 1,
    hasNextPage: false,
    hasPrevPage: false,
  });
  const [page, setPage] = useState(1);
  const [loadingDocs, setLoadingDocs] = useState(true);
  const [docsError, setDocsError] = useState('');

  // Upload state
  const [selectedFile, setSelectedFile] = useState(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('loan_policy');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadFeedback, setUploadFeedback] = useState('');
  const [uploadError, setUploadError] = useState('');

  // Row actions
  const [reprocessingId, setReprocessingId] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchDocId, setSearchDocId] = useState('');
  const [topK, setTopK] = useState(5);
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState(null);
  const [searchError, setSearchError] = useState('');

  const loadStatus = useCallback(async () => {
    setStatusError('');
    try {
      const data = await getKnowledgeStatusRequest();
      setRagStatus(data);
    } catch (err) {
      setStatusError(formatApiError(err));
    }
  }, []);

  const loadDocuments = useCallback(async () => {
    setLoadingDocs(true);
    setDocsError('');
    try {
      const result = await listKnowledgeDocumentsRequest({ page, limit: 10 });
      setDocuments(result?.documents || []);
      if (result?.pagination) setPagination(result.pagination);
    } catch (err) {
      setDocsError(formatApiError(err));
    } finally {
      setLoadingDocs(false);
    }
  }, [page]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    loadDocuments();
  }, [loadDocuments]);

  const handleFileChange = (event) => {
    setUploadError('');
    setUploadFeedback('');
    const file = event.target.files?.[0];
    if (!file) return;
    setSelectedFile(file);
    if (!title) {
      setTitle(file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim());
    }
  };

  const handleUpload = async (event) => {
    event.preventDefault();
    if (!selectedFile) {
      setUploadError('Please select a PDF file to upload.');
      return;
    }

    setUploading(true);
    setUploadProgress(0);
    setUploadError('');
    setUploadFeedback('');

    try {
      const res = await uploadKnowledgeDocumentRequest({
        file: selectedFile,
        title,
        category,
        onUploadProgress: (evt) => {
          if (evt.total) {
            setUploadProgress(Math.round((evt.loaded / evt.total) * 100));
          }
        },
      });
      setUploadFeedback(res?.message || 'Document processed successfully.');
      setSelectedFile(null);
      setTitle('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      setPage(1);
      await Promise.all([loadDocuments(), loadStatus()]);
    } catch (err) {
      const serverMsg = err?.response?.data?.message || formatApiError(err);
      setUploadError(serverMsg);
      await loadDocuments();
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  };

  const handleReprocess = async (doc) => {
    setReprocessingId(doc.id);
    setDocsError('');
    setUploadFeedback('');
    setUploadError('');

    try {
      const res = await reprocessKnowledgeDocumentRequest(doc.id);
      setUploadFeedback(res?.message || `Document ${doc.documentId} reprocessed.`);
      await loadDocuments();
    } catch (err) {
      const serverMsg = err?.response?.data?.message || formatApiError(err);
      setDocsError(serverMsg);
      await loadDocuments();
    } finally {
      setReprocessingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDocsError('');
    try {
      await deleteKnowledgeDocumentRequest(deleteTarget.id);
      setUploadFeedback(`Deleted ${deleteTarget.documentId} and its indexed chunks.`);
      setDeleteTarget(null);
      await loadDocuments();
    } catch (err) {
      setDocsError(formatApiError(err));
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const handleSearch = async (event) => {
    event.preventDefault();
    setSearchError('');
    setSearchResults(null);

    if (searchQuery.trim().length < 3) {
      setSearchError('Enter at least 3 characters to run semantic search.');
      return;
    }

    setSearching(true);
    try {
      const data = await searchKnowledgeBaseRequest({
        query: searchQuery.trim(),
        topK: Number(topK),
        documentId: searchDocId,
      });
      setSearchResults(data);
    } catch (err) {
      setSearchError(formatApiError(err));
    } finally {
      setSearching(false);
    }
  };

  const readyDocuments = documents.filter((d) => d.status === 'ready');

  const columns = [
    {
      key: 'documentId',
      header: 'Document ID',
      cellClassName: 'font-mono text-xs font-semibold text-accent',
    },
    {
      key: 'title',
      header: 'Document',
      render: (row) => (
        <div className="min-w-0 max-w-[240px]">
          <p className="truncate font-medium text-ink">{row.title}</p>
          <p className="truncate text-[11px] text-ink-muted">
            {row.originalFilename} · {formatFileSize(row.fileSizeBytes)}
          </p>
        </div>
      ),
    },
    {
      key: 'category',
      header: 'Category',
      cellClassName: 'text-xs text-ink-secondary',
      render: (row) => CATEGORY_LABELS[row.category] || row.category,
    },
    {
      key: 'counts',
      header: 'Pages / Chunks',
      align: 'right',
      cellClassName: 'tabular-nums text-xs text-ink-secondary',
      render: (row) => `${row.pageCount} / ${row.chunkCount}`,
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => (
        <div>
          <span
            className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize ${
              DOC_STATUS_STYLES[row.status] || DOC_STATUS_STYLES.uploaded
            }`}
          >
            {row.status}
          </span>
          {row.status === 'failed' && row.failureReason ? (
            <p className="mt-1 max-w-[220px] truncate text-[11px] text-risk-high" title={row.failureReason}>
              {row.failureReason}
            </p>
          ) : null}
        </div>
      ),
    },
    {
      key: 'createdAt',
      header: 'Uploaded',
      align: 'right',
      cellClassName: 'tabular-nums text-xs text-ink-muted',
      render: (row) => formatDateTime(row.createdAt),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (row) => (
        <div className="inline-flex items-center justify-end gap-1">
          <a
            href={getDocumentDownloadUrl(row.id)}
            title="Download private PDF"
            className="rounded-lg p-1.5 text-ink-secondary hover:bg-subtle hover:text-accent"
          >
            <Download className="h-4 w-4" />
          </a>
          {row.status === 'failed' || row.status === 'uploaded' ? (
            <button
              type="button"
              disabled={reprocessingId === row.id}
              onClick={() => handleReprocess(row)}
              title="Reprocess document"
              className="rounded-lg p-1.5 text-ink-secondary hover:bg-subtle hover:text-ink disabled:opacity-50"
            >
              {reprocessingId === row.id ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RotateCcw className="h-4 w-4" />
              )}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => setDeleteTarget(row)}
            title="Delete document and chunks"
            className="rounded-lg p-1.5 text-ink-secondary hover:bg-risk-high-bg hover:text-risk-high"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Knowledge Base"
        description="Upload financial documents, generate semantic embeddings, and retrieve relevant evidence with page-level citations."
        badge={
          <span className="rounded-full border border-accent-border bg-accent-light px-2.5 py-0.5 text-[11px] font-semibold text-accent">
            Semantic Retrieval
          </span>
        }
        actions={
          <button
            type="button"
            onClick={() => {
              loadStatus();
              loadDocuments();
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3.5 text-xs font-medium text-ink shadow-card hover:bg-subtle"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        }
      />

      {/* Live Infrastructure Readiness Strip */}
      {statusError ? (
        <ErrorState title="Could not read RAG configuration status" message={statusError} compact />
      ) : ragStatus ? (
        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="flex items-start gap-3 rounded-xl border border-line bg-surface p-4 shadow-card">
            {ragStatus.geminiConfigured ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-kpi-green" />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-kpi-orange" />
            )}
            <div className="min-w-0">
              <p className="text-xs font-semibold text-ink">Gemini Embeddings</p>
              <p className="mt-0.5 text-xs text-ink-secondary">
                {ragStatus.geminiConfigured ? 'API key configured' : 'GEMINI_API_KEY not configured'}
              </p>
              <p className="mt-1 font-mono text-[11px] text-ink-muted">
                {ragStatus.embeddingModel} ({ragStatus.embeddingDimension}d)
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-xl border border-line bg-surface p-4 shadow-card">
            {ragStatus.vectorIndex?.queryable ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-kpi-green" />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-kpi-orange" />
            )}
            <div className="min-w-0">
              <p className="text-xs font-semibold text-ink">Atlas Vector Search Index</p>
              <p className="mt-0.5 text-xs text-ink-secondary capitalize">
                {String(ragStatus.vectorIndex?.status || 'unknown').replace(/_/g, ' ')}
              </p>
              <p className="mt-1 truncate font-mono text-[11px] text-ink-muted">
                {ragStatus.vectorIndex?.indexName}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-xl border border-line bg-surface p-4 shadow-card sm:col-span-2 lg:col-span-1">
            <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
            <div>
              <p className="text-xs font-semibold text-ink">Chunking &amp; Limits</p>
              <p className="mt-0.5 text-xs tabular-nums text-ink-secondary">
                {ragStatus.chunkConfig.chunkSize} chars · {ragStatus.chunkConfig.chunkOverlap} overlap
              </p>
              <p className="mt-1 text-[11px] tabular-nums text-ink-muted">
                Max {ragStatus.limits.maxPdfMb} MB · {ragStatus.limits.maxPdfPages} pages
              </p>
            </div>
          </div>
        </section>
      ) : null}

      {/* Upload + Semantic Search Two-Column Row */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* PDF Upload Form */}
        <section className="rounded-2xl border border-line bg-surface p-5 shadow-card lg:col-span-5">
          <h2 className="text-[15px] font-semibold text-ink">Upload Financial PDF</h2>
          <p className="mt-0.5 text-xs text-ink-muted">
            PDFs are validated, stored privately in GridFS, extracted page-by-page, chunked, and embedded.
          </p>

          <form onSubmit={handleUpload} className="mt-4 space-y-3.5">
            <div>
              <label
                htmlFor="pdf-upload"
                className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-line-strong bg-canvas px-4 py-6 text-center transition-colors hover:border-accent hover:bg-accent-light/40"
              >
                <Upload className="h-6 w-6 text-accent" strokeWidth={1.75} />
                <p className="mt-2 text-xs font-semibold text-ink">
                  {selectedFile ? selectedFile.name : 'Choose a PDF file'}
                </p>
                <p className="mt-0.5 text-[11px] text-ink-muted">
                  {selectedFile
                    ? formatFileSize(selectedFile.size)
                    : `PDF only · up to ${ragStatus?.limits?.maxPdfMb || 15} MB`}
                </p>
                <input
                  id="pdf-upload"
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  onChange={handleFileChange}
                  disabled={uploading}
                  className="sr-only"
                />
              </label>
            </div>

            <div>
              <label htmlFor="doc-title" className="mb-1 block text-xs font-medium text-ink">
                Document Title
              </label>
              <input
                id="doc-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., RBI Master Circular on Credit Risk"
                className="h-9 w-full rounded-lg border border-line-strong bg-surface px-3 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="doc-category" className="mb-1 block text-xs font-medium text-ink">
                Document Type
              </label>
              <select
                id="doc-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="h-9 w-full rounded-lg border border-line-strong bg-surface px-3 text-xs text-ink focus:border-accent focus:outline-none"
              >
                {DOCUMENT_CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {uploading ? (
              <div className="space-y-1">
                <div className="h-2 w-full overflow-hidden rounded-full bg-subtle">
                  <div
                    className="h-full rounded-full bg-accent transition-all"
                    style={{ width: `${Math.max(uploadProgress, 8)}%` }}
                  />
                </div>
                <p className="text-[11px] text-ink-muted tabular-nums">
                  {uploadProgress < 100
                    ? `Uploading PDF... ${uploadProgress}%`
                    : 'Extracting, chunking & generating embeddings...'}
                </p>
              </div>
            ) : null}

            {uploadFeedback ? (
              <p
                role="status"
                className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800"
              >
                {uploadFeedback}
              </p>
            ) : null}

            {uploadError ? (
              <ErrorState title="Upload / ingestion failed" message={uploadError} compact />
            ) : null}

            <button
              type="submit"
              disabled={!selectedFile || uploading}
              className="flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-accent px-4 text-xs font-semibold text-white shadow-sm hover:bg-accent-hover disabled:opacity-50"
            >
              {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              {uploading ? 'Processing...' : 'Upload & Index PDF'}
            </button>
          </form>
        </section>

        {/* Semantic Retrieval Panel */}
        <section className="flex flex-col rounded-2xl border border-line bg-surface p-5 shadow-card lg:col-span-7">
          <h2 className="text-[15px] font-semibold text-ink">Semantic Retrieval (Atlas Vector Search)</h2>
          <p className="mt-0.5 text-xs text-ink-muted">
            Retrieves matching document chunks with page-level citations using semantic similarity search.
          </p>

          <form onSubmit={handleSearch} className="mt-4 space-y-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search policy clauses, collateral rules, RBI limits..."
                className="h-10 w-full rounded-lg border border-line-strong bg-surface pl-9 pr-3 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <select
                value={searchDocId}
                onChange={(e) => setSearchDocId(e.target.value)}
                aria-label="Restrict search to document"
                className="h-9 min-w-0 flex-1 rounded-lg border border-line-strong bg-surface px-2.5 text-xs text-ink focus:border-accent focus:outline-none"
              >
                <option value="">All authorized ready documents</option>
                {readyDocuments.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.documentId} — {doc.title}
                  </option>
                ))}
              </select>

              <select
                value={topK}
                onChange={(e) => setTopK(Number(e.target.value))}
                aria-label="Top K results"
                className="h-9 w-24 rounded-lg border border-line-strong bg-surface px-2.5 text-xs text-ink focus:border-accent focus:outline-none"
              >
                {[3, 5, 8, 10].map((k) => (
                  <option key={k} value={k}>
                    Top {k}
                  </option>
                ))}
              </select>

              <button
                type="submit"
                disabled={searching}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-60"
              >
                {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
                Search
              </button>
            </div>
          </form>

          <div className="mt-4 flex-1">
            {searchError ? (
              <ErrorState title="Semantic search unavailable" message={searchError} compact />
            ) : searchResults?.results?.length ? (
              <div className="space-y-3 max-h-[340px] overflow-y-auto pr-1">
                {searchResults.results.map((item) => (
                  <article
                    key={item.chunkId}
                    className="rounded-xl border border-line bg-canvas p-3.5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-ink">
                          {item.documentTitle}
                        </p>
                        <p className="mt-0.5 text-[11px] text-ink-muted">
                          <span className="font-mono text-accent">{item.documentId}</span> · p.{' '}
                          {item.pageStart === item.pageEnd
                            ? item.pageStart
                            : `${item.pageStart}–${item.pageEnd}`}
                          {item.sectionTitle ? ` · ${item.sectionTitle}` : ''}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full border border-accent-border bg-accent-light px-2 py-0.5 font-mono text-[10.5px] font-semibold text-accent">
                        score {item.score !== null ? item.score.toFixed(4) : '—'}
                      </span>
                    </div>
                    <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-ink-secondary">
                      {item.text}
                    </p>
                  </article>
                ))}
              </div>
            ) : (
              <div className="flex h-40 flex-col items-center justify-center rounded-xl border border-dashed border-line-strong bg-canvas px-4 text-center">
                <FileText className="h-5 w-5 text-ink-muted" />
                <p className="mt-2 text-xs font-medium text-ink">No retrieval results yet</p>
                <p className="mt-0.5 text-[11px] text-ink-muted">
                  Run a query once documents are indexed and Atlas Vector Search is ready.
                </p>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Documents Table */}
      <section className="space-y-3">
        <div>
          <h2 className="text-[16px] font-bold text-ink">Uploaded Documents</h2>
          <p className="text-xs text-ink-muted">
            {pagination.totalRecords} authorized document(s) in MongoDB GridFS
          </p>
        </div>

        {docsError ? (
          <ErrorState title="Document error" message={docsError} onRetry={loadDocuments} compact />
        ) : null}

        <DataTable
          columns={columns}
          data={documents}
          rowKey="id"
          loading={loadingDocs}
          emptyTitle="No financial PDFs uploaded yet"
          emptyDescription="Upload a loan policy, RBI circular, or credit guideline PDF above to start building your RAG knowledge base."
        />

        {!loadingDocs && pagination.totalRecords > 0 ? (
          <div className="flex items-center justify-between px-1 text-xs text-ink-secondary">
            <span className="tabular-nums">
              Page <strong className="text-ink">{pagination.currentPage}</strong> of{' '}
              <strong className="text-ink">{pagination.totalPages}</strong>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!pagination.hasPrevPage}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-line-strong bg-surface px-3 font-medium text-ink hover:bg-subtle disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Previous
              </button>
              <button
                type="button"
                disabled={!pagination.hasNextPage}
                onClick={() => setPage((p) => p + 1)}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-line-strong bg-surface px-3 font-medium text-ink hover:bg-subtle disabled:opacity-40"
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ) : null}
      </section>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete knowledge document?"
        description={
          deleteTarget
            ? `This will permanently remove ${deleteTarget.documentId} (${deleteTarget.originalFilename}), its private GridFS PDF file, and all ${deleteTarget.chunkCount} vector chunks.`
            : ''
        }
        confirmLabel="Delete Permanently"
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
