import { Fragment } from 'react';
import {
  parseSafeMarkdown,
  type InlineToken,
  type MarkdownBlock,
} from '@/lib/sanitizeMarkdown';
import { cn } from '@/lib/cn';

function renderInlineTokens(tokens: InlineToken[]) {
  return tokens.map((token, idx) => {
    switch (token.type) {
      case 'bold':
        return (
          <strong key={idx} className="font-semibold text-fg">
            {token.value}
          </strong>
        );
      case 'italic':
        return (
          <em key={idx} className="italic">
            {token.value}
          </em>
        );
      case 'code':
        return (
          <code
            key={idx}
            className="rounded bg-surface-sunken border border-border px-1 py-0.5 font-mono text-[0.85em] text-accent"
          >
            {token.value}
          </code>
        );
      case 'link':
        return (
          <a
            key={idx}
            href={token.href}
            target={token.href.startsWith('/') || token.href.startsWith('#') ? undefined : '_blank'}
            rel="noopener noreferrer nofollow"
            className="text-accent underline underline-offset-2 hover:brightness-110"
          >
            {token.label}
          </a>
        );
      case 'text':
      default:
        return <Fragment key={idx}>{token.value}</Fragment>;
    }
  });
}

function renderBlock(block: MarkdownBlock, key: number) {
  switch (block.type) {
    case 'heading': {
      const content = renderInlineTokens(block.tokens);
      if (block.level === 1) {
        return (
          <h1 key={key} className="text-lg font-bold tracking-tight text-fg mt-3 first:mt-0">
            {content}
          </h1>
        );
      }
      if (block.level === 2) {
        return (
          <h2
            key={key}
            className="text-sm font-bold uppercase tracking-wide text-fg border-b border-border pb-1 mt-4 first:mt-0"
          >
            {content}
          </h2>
        );
      }
      return (
        <h3 key={key} className="text-sm font-semibold text-fg mt-3 first:mt-0">
          {content}
        </h3>
      );
    }
    case 'paragraph':
      return (
        <p key={key} className="text-sm text-fg-secondary leading-relaxed break-words">
          {renderInlineTokens(block.tokens)}
        </p>
      );
    case 'blockquote':
      return (
        <blockquote
          key={key}
          className="border-l-2 border-accent/60 pl-3 text-xs text-fg-muted italic"
        >
          {renderInlineTokens(block.tokens)}
        </blockquote>
      );
    case 'codeblock':
      return (
        <pre
          key={key}
          className="rounded-lg border border-border bg-surface-sunken p-3 font-mono text-xs text-fg-secondary whitespace-pre-wrap break-words overflow-x-auto"
        >
          <code>{block.code}</code>
        </pre>
      );
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul';
      return (
        <Tag
          key={key}
          className={cn(
            'space-y-1 pl-5 text-sm text-fg-secondary',
            block.ordered ? 'list-decimal' : 'list-disc',
          )}
        >
          {block.items.map((itemTokens, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInlineTokens(itemTokens)}
            </li>
          ))}
        </Tag>
      );
    }
    case 'table':
      return (
        <div key={key} className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-xs text-left border-collapse">
            <thead className="bg-surface-sunken border-b border-border text-fg-muted uppercase text-[10px] tracking-wider">
              <tr>
                {block.headers.map((headerTokens, idx) => (
                  <th key={idx} className="px-3 py-2 font-semibold">
                    {renderInlineTokens(headerTokens)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {block.rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {row.map((cellTokens, cIdx) => (
                    <td key={cIdx} className="px-3 py-2 text-fg-secondary">
                      {renderInlineTokens(cellTokens)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

export interface SafeMarkdownProps {
  content: string;
  className?: string;
}

/**
 * Renders untrusted Markdown strictly as React elements with zero `dangerouslySetInnerHTML`.
 */
export function SafeMarkdown({ content, className }: SafeMarkdownProps) {
  const blocks = parseSafeMarkdown(content);
  return <div className={cn('space-y-2.5', className)}>{blocks.map(renderBlock)}</div>;
}
