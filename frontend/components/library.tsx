'use client';

import {
  AlertCircle,
  Check,
  ChevronRight,
  FileText,
  FolderOpen,
  Layers3,
  LoaderCircle,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import { useId, useRef, useState } from 'react';
import type { ContractDocument, IndexStatus } from '@/lib/contracts';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface LibraryProps {
  documents: ContractDocument[];
  statuses: Record<string, IndexStatus>;
  selected: string | undefined;
  uploading: boolean;
  deleting: string | undefined;
  retrying: string | undefined;
  refreshing: boolean;
  error: string;
  onSelect: (id?: string) => void;
  onUpload: (file: File) => void;
  onRetry: (id: string) => void;
  onRemove: (document: ContractDocument) => void;
  onRefresh: () => void;
}

export function Library(props: LibraryProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const heading = useId();

  return (
    <section className="side-inner library" aria-labelledby={heading}>
      <header className="panel-heading">
        <span className="panel-icon">
          <FolderOpen size={17} />
        </span>
        <h2 id={heading}>Library</h2>
        <Button
          variant="ghost"
          size="icon"
          className="ml-auto size-8"
          aria-label="Refresh library"
          title="Refresh library"
          onClick={props.onRefresh}
          disabled={props.refreshing}
        >
          <RefreshCw className={props.refreshing ? 'animate-spin' : ''} />
        </Button>
      </header>
      <div className="library-help">
        Manage your contracts and their indexing status.
      </div>
      <div
        className={cn('dropzone', dragging && 'dropzone-active')}
        onDragEnter={(event) => {
          event.preventDefault();
          if (event.dataTransfer.types.includes('Files')) {
            dragDepth.current++;
            setDragging(true);
          }
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={(event) => {
          event.preventDefault();
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (!dragDepth.current) setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          dragDepth.current = 0;
          setDragging(false);
          const file = event.dataTransfer.files.item(0);
          if (file && !props.uploading) props.onUpload(file);
        }}
      >
        <input
          ref={fileInput}
          type="file"
          accept=".pdf,application/pdf"
          hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.item(0);
            event.currentTarget.value = '';
            if (file) props.onUpload(file);
          }}
        />
        <Button
          id="upload-contract"
          variant="outline"
          className="upload-button"
          disabled={props.uploading}
          onClick={() => fileInput.current?.click()}
        >
          {props.uploading ? (
            <LoaderCircle className="animate-spin" />
          ) : (
            <Upload />
          )}
          {props.uploading ? 'Uploading PDF…' : 'Upload PDF'}
        </Button>
        <p>{dragging ? 'Drop to upload' : 'Drag and drop · 10 MiB max'}</p>
      </div>
      {props.error && (
        <p className="library-error error-text" role="alert">
          {props.error}
        </p>
      )}
      <div className="library-label">
        <h3>Documents</h3>
        <span>{props.documents.length}</span>
      </div>
      <button
        type="button"
        className={cn('scope-option', !props.selected && 'scope-selected')}
        aria-pressed={!props.selected}
        onClick={() => props.onSelect()}
      >
        <Layers3 size={16} /> All documents{' '}
        <ChevronRight className="ml-auto" size={14} />
      </button>
      <div className="document-list">
        {props.documents.length === 0 && !props.error && (
          <p className="library-empty">No contracts uploaded.</p>
        )}
        {props.documents.map((document) => {
          const status = props.statuses[document.id];
          const retrying = props.retrying === document.id;
          const label = retrying
            ? 'Retrying'
            : status?.status === 'indexed'
              ? 'Indexed'
              : status?.status === 'pending'
                ? 'Indexing'
                : status?.status === 'failed'
                  ? 'Indexing failed'
                  : 'Status unavailable';
          return (
            <div
              className={cn(
                'document-row',
                props.selected === document.id && 'scope-selected',
              )}
              key={document.id}
            >
              <button
                type="button"
                className="document-select"
                aria-pressed={props.selected === document.id}
                onClick={() => props.onSelect(document.id)}
              >
                <FileText size={17} className="document-icon" />
                <span className="document-details">
                  <span className="document-title">{document.title}</span>
                  <span
                    className={cn(
                      'document-status',
                      status?.status === 'indexed'
                        ? 'status-ready'
                        : status?.status === 'failed'
                          ? 'status-error'
                          : '',
                    )}
                  >
                    {retrying || status?.status === 'pending' ? (
                      <LoaderCircle size={11} className="animate-spin" />
                    ) : status?.status === 'indexed' ? (
                      <Check size={11} />
                    ) : status?.status === 'failed' ? (
                      <AlertCircle size={11} />
                    ) : null}
                    {label}
                    {status?.status === 'pending' &&
                      status.totalChunks > 0 &&
                      ' · ' + status.indexedChunks + '/' + status.totalChunks}
                  </span>
                </span>
              </button>
              <div className="document-actions">
                {status?.status === 'failed' && (
                  <Button
                    className="size-7"
                    size="icon"
                    variant="ghost"
                    aria-label={'Retry indexing ' + document.title}
                    title="Retry indexing"
                    disabled={Boolean(props.retrying)}
                    onClick={() => props.onRetry(document.id)}
                  >
                    <RefreshCw />
                  </Button>
                )}
                <Button
                  className="size-7"
                  size="icon"
                  variant="ghost"
                  aria-label={'Delete ' + document.title}
                  title="Delete document"
                  disabled={Boolean(props.deleting)}
                  onClick={() => props.onRemove(document)}
                >
                  <Trash2 />
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
