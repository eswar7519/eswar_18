import React, { useState, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Upload, Search, Trash2, FileText, Plus } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import {
  type AuthUser,
  type KnowledgeDocRecord,
  formatDateTime,
  humanizeLabel,
} from '../types/api.ts';
import { ConfirmDialog } from './ui/ConfirmDialog.tsx';

export function KnowledgeBaseView({
  user,
  onToast,
}: {
  user: AuthUser;
  onToast: (message: string, tone: 'success' | 'error' | 'info') => void;
}) {
  const qc = useQueryClient();
  const isAdmin = user.role === 'admin';
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [showAdd, setShowAdd] = useState(false);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('refunds');
  const [content, setContent] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<
    Array<{ documentId: number; title: string; category: string; snippet: string; score: number }>
  >([]);
  const [deleteTarget, setDeleteTarget] = useState<KnowledgeDocRecord | null>(null);

  const { data, isLoading } = useQuery<{ documents: KnowledgeDocRecord[] }>({
    queryKey: ['knowledge'],
    queryFn: async () => {
      const res = await authFetch('/api/knowledge');
      if (!res.ok) throw new Error('Failed to load knowledge base.');
      return res.json();
    },
  });

  const uploadMutation = useMutation({
    mutationFn: async () => {
      if (selectedFile) {
        const fd = new FormData();
        fd.append('file', selectedFile);
        fd.append('title', title || selectedFile.name);
        fd.append('category', category);
        const res = await authFetch('/api/knowledge', { method: 'POST', body: fd });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to upload document.');
        return json;
      }
      const res = await authFetch('/api/knowledge', {
        method: 'POST',
        body: JSON.stringify({ title, category, content }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to index document.');
      return json;
    },
    onSuccess: (json) => {
      setShowAdd(false);
      setTitle('');
      setContent('');
      setSelectedFile(null);
      qc.invalidateQueries({ queryKey: ['knowledge'] });
      onToast(`Indexed "${json.document?.title}" (${json.document?.chunkCount} chunks).`, 'success');
    },
    onError: (err: Error) => onToast(err.message, 'error'),
  });

  const searchMutation = useMutation({
    mutationFn: async () => {
      const res = await authFetch('/api/knowledge/search', {
        method: 'POST',
        body: JSON.stringify({ query: searchQuery.trim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Search failed.');
      return json;
    },
    onSuccess: (json) => setSearchResults(json.results ?? []),
    onError: (err: Error) => onToast(err.message, 'error'),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      const res = await authFetch(`/api/knowledge/${id}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Delete failed.');
      return json;
    },
    onSuccess: () => {
      setDeleteTarget(null);
      qc.invalidateQueries({ queryKey: ['knowledge'] });
      onToast('Document removed from knowledge base.', 'info');
    },
    onError: (err: Error) => onToast(err.message, 'error'),
  });

  const docs = data?.documents ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            AI Knowledge Base
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Upload policy documents (PDF, Markdown, TXT, CSV) to ground AI responses with verified citations.
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={() => setShowAdd(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium whitespace-nowrap self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            Add Document
          </button>
        )}
      </div>

      {/* RAG Search Tester */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
          Test Retrieval-Augmented Search
        </h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (searchQuery.trim().length >= 2) searchMutation.mutate();
          }}
          className="flex flex-col sm:flex-row gap-2.5"
        >
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="e.g., How many days for a defective headphone refund?"
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>
          <button
            type="submit"
            disabled={searchMutation.isPending || searchQuery.trim().length < 2}
            className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-medium disabled:opacity-50 whitespace-nowrap"
          >
            {searchMutation.isPending ? 'Searching...' : 'Retrieve Matches'}
          </button>
        </form>

        {searchResults.length > 0 && (
          <div className="mt-4 divide-y divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800">
            {searchResults.map((hit, idx) => (
              <div key={`${hit.documentId}-${idx}`} className="py-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {hit.title} · {humanizeLabel(hit.category)}
                  </span>
                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    Score {(hit.score * 100).toFixed(0)}%
                  </span>
                </div>
                <p className="mt-1 text-slate-600 dark:text-slate-400 leading-relaxed">{hit.snippet}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Indexed Documents Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-5">Document</th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4 text-right">Chunks</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Indexed</th>
                {isAdmin && <th className="py-3 px-5 text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-500">Loading documents...</td>
                </tr>
              ) : docs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-500">
                    No policy documents indexed yet.
                  </td>
                </tr>
              ) : (
                docs.map((doc) => (
                  <tr key={doc.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3.5 px-5">
                      <div className="flex items-center gap-2.5">
                        <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                        <div>
                          <div className="font-medium text-slate-900 dark:text-slate-100">{doc.title}</div>
                          <div className="text-xs font-mono text-slate-500 dark:text-slate-400">{doc.fileName}</div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-slate-600 dark:text-slate-400">
                      {humanizeLabel(doc.category)}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {doc.chunkCount}
                    </td>
                    <td className="py-3.5 px-4 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                      {humanizeLabel(doc.status)}
                    </td>
                    <td className="py-3.5 px-4 text-right text-xs tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {formatDateTime(doc.createdAt)}
                    </td>
                    {isAdmin && (
                      <td className="py-3.5 px-5 text-right">
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(doc)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
                          aria-label={`Delete ${doc.title}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Document Modal */}
      <ConfirmDialog
        open={showAdd}
        title="Add Policy Document"
        description="Upload a PDF, Markdown, TXT, or CSV file — or paste policy text directly. Documents are automatically chunked and embedded for RAG retrieval."
        confirmLabel="Index Document"
        isPending={uploadMutation.isPending}
        onConfirm={() => uploadMutation.mutate()}
        onCancel={() => setShowAdd(false)}
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Title</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Holiday Return Policy"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              >
                <option value="refunds">Refunds</option>
                <option value="returns">Returns</option>
                <option value="shipping">Shipping</option>
                <option value="products">Products</option>
                <option value="policies">Policies</option>
                <option value="faq">FAQ</option>
              </select>
            </div>
          </div>

          <div>
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,.md,.txt,.csv"
              className="hidden"
              onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="w-full py-3 px-4 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center gap-2"
            >
              <Upload className="w-4 h-4" />
              {selectedFile ? `Selected: ${selectedFile.name}` : 'Upload PDF, Markdown, TXT, or CSV (max 5MB)'}
            </button>
          </div>

          {!selectedFile && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Or Paste Document Text
              </label>
              <textarea
                rows={5}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="Paste verified company policy text here..."
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
          )}
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete Knowledge Document?"
        description={`Removing "${deleteTarget?.title}" will also delete its indexed chunks so the AI agent no longer cites it.`}
        confirmLabel="Delete Document"
        confirmTone="danger"
        isPending={deleteMutation.isPending}
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
