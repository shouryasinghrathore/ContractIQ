'use client';

import { BookOpen, FileText, Quote } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { Exchange } from '@/components/chat';
import { cn } from '@/lib/utils';

export function Sources({
  exchange,
  focused,
}: {
  exchange?: Exchange;
  focused: number | null;
}) {
  const citations = exchange?.answer?.citations ?? [];
  const active = useRef<HTMLElement>(null);

  useEffect(() => {
    if (focused !== null) {
      active.current?.focus({ preventScroll: true });
      active.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [exchange?.id, focused]);

  return (
    <section className="side-inner sources" aria-labelledby="sources-heading">
      <header className="panel-heading">
        <span className="panel-icon">
          <BookOpen size={17} />
        </span>
        <h2 id="sources-heading">Sources</h2>
        {citations.length > 0 && (
          <span className="source-count">{citations.length}</span>
        )}
      </header>
      <p className="library-help">Supporting excerpts from your contracts.</p>
      {citations.length === 0 ? (
        <div className="source-empty">
          <span>
            <Quote size={23} strokeWidth={1.25} />
          </span>
          <h3>No sources yet</h3>
          <p>
            Cited passages and page references will appear here after an answer.
          </p>
        </div>
      ) : (
        <div className="source-list">
          <p className="source-question" title={exchange?.question}>
            {exchange?.question}
          </p>
          {citations.map((citation, index) => (
            <article
              className={cn(
                'source-article',
                index === focused && 'source-active',
              )}
              key={citation.chunkId + ':' + index}
              tabIndex={-1}
              ref={index === focused ? active : undefined}
            >
              <header>
                <span className="source-number">{index + 1}</span>
                <span>
                  {citation.pageNumber
                    ? 'Page ' + citation.pageNumber
                    : 'Document excerpt'}
                </span>
              </header>
              <h3>
                <FileText size={15} /> {citation.documentTitle}
              </h3>
              <blockquote>{citation.excerpt}</blockquote>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
