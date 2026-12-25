'use client';

import {
  ArrowRight,
  ArrowUp,
  CalendarClock,
  Gavel,
  LoaderCircle,
  MessageSquareText,
  SlidersHorizontal,
  Upload,
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Mark } from '@/components/brand';
import { Button } from '@/components/ui/button';
import { strategies, type Answer, type Strategy } from '@/lib/contracts';

export interface Exchange {
  id: string;
  question: string;
  scope: string;
  documentId?: string;
  answer?: Answer;
  error?: string;
}

const strategyLabels: Record<Strategy, string> = {
  keyword: 'Keyword',
  semantic: 'Semantic',
  hybrid: 'Hybrid',
};
const suggestions = [
  {
    icon: CalendarClock,
    label: 'Payment terms',
    question: 'What are the payment terms and deadlines?',
  },
  {
    icon: Gavel,
    label: 'Termination clauses',
    question: 'How can either party terminate the agreement?',
  },
];

export function Chat({
  scope,
  hasDocuments,
  exchanges,
  busy,
  strategy,
  rerank,
  onStrategy,
  onRerank,
  onAsk,
  onCitation,
  onOpenLibrary,
}: {
  scope: string;
  hasDocuments: boolean;
  exchanges: Exchange[];
  busy: boolean;
  strategy: Strategy;
  rerank: boolean;
  onStrategy: (value: Strategy) => void;
  onRerank: (value: boolean) => void;
  onAsk: (question: string) => void;
  onCitation: (exchange: Exchange, index: number) => void;
  onOpenLibrary: () => void;
}) {
  const [draft, setDraft] = useState('');
  const [advanced, setAdvanced] = useState(false);
  const feed = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const reduce = useReducedMotion();

  useEffect(() => {
    if (exchanges.length)
      feed.current?.scrollTo({
        top: feed.current.scrollHeight,
        behavior: 'instant',
      });
  }, [exchanges]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.trim() || busy || !hasDocuments) return;
    onAsk(draft.trim());
    setDraft('');
  }

  return (
    <section className="chat-inner" aria-label="Contract chat">
      <header className="chat-heading">
        <div className="chat-label">
          <MessageSquareText size={17} />
          <h1>Contract chat</h1>
        </div>
        <span className="scope-chip" title={scope}>
          <span />
          {scope}
        </span>
      </header>
      <div className="chat-feed" ref={feed} aria-live="polite">
        {exchanges.length === 0 ? (
          <motion.div
            className="chat-empty"
            initial={reduce ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3 }}
          >
            <div className="hero-mark">
              <Mark />
            </div>
            <h2>
              Ask your <em>contracts.</em>
            </h2>
            <p>
              {hasDocuments
                ? 'Get a clear answer with citations you can verify.'
                : 'Upload a contract to ask questions and trace answers back to the source.'}
            </p>
            {hasDocuments ? (
              <div className="suggestions">
                {suggestions.map(({ icon: Icon, label, question }) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => {
                      setDraft(question);
                      input.current?.focus();
                    }}
                  >
                    <Icon size={16} /> {label} <ArrowRight size={14} />
                  </button>
                ))}
              </div>
            ) : (
              <Button
                className="mt-5"
                variant="outline"
                onClick={onOpenLibrary}
              >
                <Upload /> Go to uploads
              </Button>
            )}
          </motion.div>
        ) : (
          <div className="thread">
            {exchanges.map((exchange) => (
              <motion.article
                key={exchange.id}
                initial={reduce ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className="exchange"
              >
                <div className="user-message">
                  <span>{exchange.scope}</span>
                  <p>{exchange.question}</p>
                </div>
                <div className="answer-message">
                  <Mark />
                  <div className="answer-content">
                    <h3>ContractIQ</h3>
                    {exchange.error ? (
                      <p className="error-text" role="alert">
                        {exchange.error}
                      </p>
                    ) : exchange.answer?.status === 'answered' ? (
                      <>
                        <div className="markdown">
                          <Markdown
                            remarkPlugins={[remarkGfm]}
                            skipHtml
                            components={{
                              a: ({ children }) => <span>{children}</span>,
                              img: () => null,
                            }}
                          >
                            {exchange.answer.answer}
                          </Markdown>
                        </div>
                        {exchange.answer.citations.length > 0 && (
                          <div
                            className="citation-links"
                            aria-label="Citations"
                          >
                            {exchange.answer.citations.map(
                              (citation, index) => (
                                <button
                                  key={citation.chunkId + ':' + index}
                                  type="button"
                                  className="citation-link"
                                  aria-label={
                                    'View citation ' +
                                    (index + 1) +
                                    ' from ' +
                                    citation.documentTitle
                                  }
                                  onClick={() => onCitation(exchange, index)}
                                >
                                  <span>{index + 1}</span>
                                  {citation.pageNumber
                                    ? 'Page ' + citation.pageNumber
                                    : 'Excerpt'}
                                </button>
                              ),
                            )}
                          </div>
                        )}
                      </>
                    ) : exchange.answer ? (
                      <p className="insufficient">
                        I couldn’t find enough evidence to answer that. Try a
                        narrower question or choose a different contract.
                      </p>
                    ) : (
                      <p className="thinking">
                        <LoaderCircle size={15} className="animate-spin" />{' '}
                        Reviewing the contract…
                      </p>
                    )}
                  </div>
                </div>
              </motion.article>
            ))}
          </div>
        )}
      </div>
      <div className="composer-area">
        <form onSubmit={submit} className="composer">
          <label className="sr-only" htmlFor="question">
            Ask about your contracts
          </label>
          <textarea
            ref={input}
            id="question"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={
              hasDocuments
                ? 'Ask about your contracts…'
                : 'Upload a contract to start asking…'
            }
            maxLength={1000}
            rows={2}
            disabled={!hasDocuments}
            onKeyDown={(event) => {
              if (
                event.key === 'Enter' &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
          />
          {advanced && (
            <div className="advanced-options" id="search-options">
              <label>
                Search method{' '}
                <select
                  value={strategy}
                  onChange={(event) =>
                    onStrategy(event.target.value as Strategy)
                  }
                >
                  {strategies.map((option) => (
                    <option value={option} key={option}>
                      {strategyLabels[option]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="rerank-option">
                <input
                  type="checkbox"
                  checked={rerank}
                  onChange={(event) => onRerank(event.target.checked)}
                />{' '}
                Rerank results
              </label>
            </div>
          )}
          <div className="composer-actions">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="settings-button"
              aria-expanded={advanced}
              aria-controls={advanced ? 'search-options' : undefined}
              onClick={() => setAdvanced(!advanced)}
            >
              <SlidersHorizontal /> <span>Advanced</span>
            </Button>
            <span className="strategy-chip">{strategyLabels[strategy]}</span>
            <Button
              type="submit"
              size="icon"
              className="send-button"
              aria-label="Send question"
              disabled={!hasDocuments || !draft.trim() || busy}
            >
              {busy ? <LoaderCircle className="animate-spin" /> : <ArrowUp />}
            </Button>
          </div>
        </form>
        <p className="composer-note">
          Verify important answers against the cited clauses.
        </p>
      </div>
    </section>
  );
}
