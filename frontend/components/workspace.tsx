'use client';

import {
  BookOpen,
  FolderOpen,
  LoaderCircle,
  LogOut,
  MessageSquareText,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Brand } from '@/components/brand';
import { Chat, type Exchange } from '@/components/chat';
import { Library } from '@/components/library';
import { Sources } from '@/components/sources';
import { Confirmation } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { contractApi } from '@/lib/api';
import {
  MAX_PDF_BYTES,
  type ContractDocument,
  type IndexStatus,
  type Strategy,
} from '@/lib/contracts';
import { cn } from '@/lib/utils';

const panels = [
  { key: 'library', label: 'Library', icon: FolderOpen },
  { key: 'chat', label: 'Chat', icon: MessageSquareText },
  { key: 'sources', label: 'Sources', icon: BookOpen },
] as const;

function errorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : 'Something went wrong. Try again.';
}

export function Workspace({
  initialDocuments,
  initialError,
  initialStrategy,
}: {
  initialDocuments: ContractDocument[];
  initialError: string;
  initialStrategy: Strategy;
}) {
  const [documents, setDocuments] = useState(initialDocuments);
  const [selected, setSelected] = useState<string>();
  const [statuses, setStatuses] = useState<Record<string, IndexStatus>>({});
  const [refreshing, setRefreshing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [retrying, setRetrying] = useState<string>();
  const [deleting, setDeleting] = useState(false);
  const [confirm, setConfirm] = useState<ContractDocument>();
  const [deleteError, setDeleteError] = useState('');
  const [libraryError, setLibraryError] = useState(initialError);
  const [logoutError, setLogoutError] = useState('');
  const [active, setActive] = useState<(typeof panels)[number]['key']>('chat');
  const [strategy, setStrategy] = useState<Strategy>(initialStrategy);
  const [rerank, setRerank] = useState(false);
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [asking, setAsking] = useState(false);
  const [sourceSelection, setSourceSelection] = useState<{
    exchangeId: string;
    index: number;
  }>();
  const deletingTrigger = useRef<HTMLElement | null>(null);
  const scope =
    documents.find(({ id }) => id === selected)?.title ?? 'All documents';

  useEffect(() => {
    const controller = new AbortController();
    const ids = documents.map(({ id }) => id);
    async function load(ids: string[]) {
      for (
        let offset = 0;
        offset < ids.length && !controller.signal.aborted;
        offset += 6
      ) {
        await Promise.all(
          ids.slice(offset, offset + 6).map(async (id) => {
            try {
              const status = await contractApi.status(id, controller.signal);
              if (!controller.signal.aborted)
                setStatuses((current) => ({ ...current, [id]: status }));
            } catch {
              // An unavailable status remains visible as such. The library refresh retries it.
            }
          }),
        );
      }
    }
    void load(ids);
    return () => controller.abort();
  }, [documents]);

  const pendingIds = documents
    .filter(({ id }) => statuses[id]?.status === 'pending')
    .map(({ id }) => id)
    .join(',');
  useEffect(() => {
    if (!pendingIds) return;
    const controller = new AbortController();
    let polling = false;
    const timer = setInterval(() => {
      if (polling) return;
      polling = true;
      void Promise.all(
        pendingIds
          .split(',')
          .slice(0, 12)
          .map(async (id) => {
            try {
              const status = await contractApi.status(id, controller.signal);
              if (!controller.signal.aborted)
                setStatuses((current) => ({ ...current, [id]: status }));
            } catch {
              /* Keep the last known status. */
            }
          }),
      ).finally(() => {
        polling = false;
      });
    }, 7000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [pendingIds]);

  async function refresh() {
    setRefreshing(true);
    setLibraryError('');
    try {
      const items = await contractApi.documents();
      setDocuments(items);
      if (!items.some(({ id }) => id === selected)) setSelected(undefined);
    } catch (error) {
      setLibraryError(errorMessage(error));
    } finally {
      setRefreshing(false);
    }
  }

  async function upload(file: File) {
    if (uploading) return;
    setLibraryError('');
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      setLibraryError('Choose a PDF file.');
      return;
    }
    if (file.size > MAX_PDF_BYTES || file.size === 0) {
      setLibraryError(
        file.size === 0
          ? 'This PDF is empty.'
          : 'PDF uploads are limited to 10 MiB.',
      );
      return;
    }
    setUploading(true);
    try {
      const document = await contractApi.upload(file);
      const { id, title, createdAt } = document;
      setDocuments((current) => [...current, { id, title, createdAt }]);
      setSelected(id);
    } catch (error) {
      setLibraryError(errorMessage(error));
    } finally {
      setUploading(false);
    }
  }

  async function retry(id: string) {
    setRetrying(id);
    setLibraryError('');
    try {
      const status = await contractApi.retry(id);
      setStatuses((current) => ({ ...current, [id]: status }));
    } catch (error) {
      setLibraryError(errorMessage(error));
    } finally {
      setRetrying(undefined);
    }
  }

  function closeConfirm() {
    setConfirm(undefined);
    setDeleteError('');
    requestAnimationFrame(() => deletingTrigger.current?.focus());
  }

  async function remove() {
    if (!confirm || deleting) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await contractApi.remove(confirm.id);
      setDocuments((current) => current.filter(({ id }) => id !== confirm.id));
      // Removing any exchange that used this evidence also removes copies from this open session.
      setExchanges((current) =>
        current.filter(
          ({ documentId, answer }) =>
            documentId !== confirm.id &&
            !answer?.citations.some(
              (citation) => citation.documentId === confirm.id,
            ),
        ),
      );
      if (selected === confirm.id) setSelected(undefined);
      setSourceSelection(undefined);
      closeConfirm();
    } catch (error) {
      setDeleteError(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  }

  async function ask(question: string) {
    if (asking) return;
    setAsking(true);
    const id = crypto.randomUUID();
    setExchanges((current) => [
      ...current,
      { id, question, scope, documentId: selected },
    ]);
    setSourceSelection(undefined);
    try {
      const answer = await contractApi.ask({
        question,
        strategy,
        rerank,
        documentId: selected,
      });
      setExchanges((current) =>
        current.map((item) => (item.id === id ? { ...item, answer } : item)),
      );
    } catch (error) {
      setExchanges((current) =>
        current.map((item) =>
          item.id === id ? { ...item, error: errorMessage(error) } : item,
        ),
      );
    } finally {
      setAsking(false);
    }
  }

  async function logout() {
    setLogoutError('');
    try {
      await contractApi.logout();
      window.location.replace('/login');
    } catch (error) {
      setLogoutError(errorMessage(error));
    }
  }

  const sourceExchange = sourceSelection
    ? exchanges.find(({ id }) => id === sourceSelection.exchangeId)
    : exchanges.at(-1);

  return (
    <main className="workspace">
      <header className="app-header">
        <Brand />
        <div className="header-actions">
          {logoutError && (
            <span className="error-text" role="alert">
              {logoutError}
            </span>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={logout}
            aria-label="Sign out"
          >
            <LogOut /> <span>Sign out</span>
          </Button>
        </div>
      </header>
      <nav className="mobile-nav" aria-label="Workspace panels">
        {panels.map(({ key, label, icon: Icon }) => (
          <button
            type="button"
            key={key}
            onClick={() => setActive(key)}
            aria-pressed={active === key}
            aria-controls={'panel-' + key}
            className={cn(active === key && 'mobile-active')}
          >
            <Icon size={17} />
            {label}
          </button>
        ))}
      </nav>
      <div className="workspace-grid">
        <div
          id="panel-library"
          className={cn(
            'panel panel-library',
            active === 'library' && 'panel-visible',
          )}
        >
          <Library
            documents={documents}
            selected={selected}
            statuses={statuses}
            error={libraryError}
            uploading={uploading}
            retrying={retrying}
            refreshing={refreshing}
            deleting={
              deleting || asking ? (confirm?.id ?? 'disabled') : undefined
            }
            onRefresh={refresh}
            onRetry={retry}
            onUpload={upload}
            onRemove={(contract) => {
              deletingTrigger.current =
                document.activeElement instanceof HTMLElement
                  ? document.activeElement
                  : null;
              setConfirm(contract);
            }}
            onSelect={(id) => {
              setSelected(id);
              setActive('chat');
            }}
          />
        </div>
        <div
          id="panel-chat"
          className={cn(
            'panel panel-chat',
            active === 'chat' && 'panel-visible',
          )}
        >
          <Chat
            scope={scope}
            hasDocuments={documents.length > 0}
            exchanges={exchanges}
            busy={asking}
            strategy={strategy}
            rerank={rerank}
            onStrategy={setStrategy}
            onRerank={setRerank}
            onAsk={ask}
            onOpenLibrary={() => {
              setActive('library');
              requestAnimationFrame(() =>
                document.getElementById('upload-contract')?.focus(),
              );
            }}
            onCitation={(exchange, index) => {
              setSourceSelection({ exchangeId: exchange.id, index });
              setActive('sources');
            }}
          />
        </div>
        <div
          id="panel-sources"
          className={cn(
            'panel panel-sources',
            active === 'sources' && 'panel-visible',
          )}
        >
          <Sources
            exchange={sourceExchange}
            focused={sourceSelection?.index ?? null}
          />
        </div>
      </div>
      <Confirmation
        open={Boolean(confirm)}
        busy={deleting}
        error={deleteError}
        close={() => {
          if (!deleting) closeConfirm();
        }}
        title="Delete this contract?"
        description={
          confirm
            ? '“' +
              confirm.title +
              '” and its indexed evidence will be removed from your workspace.'
            : ''
        }
        actions={
          <Button variant="destructive" onClick={remove} disabled={deleting}>
            {deleting && <LoaderCircle className="animate-spin" />}{' '}
            {deleteError ? 'Retry deletion' : 'Delete contract'}
          </Button>
        }
      />
    </main>
  );
}
