/**
 * Pure safe Markdown & untrusted-text sanitization utilities.
 *
 * Security design:
 * - Zero `dangerouslySetInnerHTML` anywhere in OpsPilot Web.
 * - Raw HTML tags (`<script>`, `<iframe>`, `<img>`, `<svg>`, etc.) and inline event
 *   handlers (`onerror=`, `onclick=`) are stripped / neutralised before rendering or export.
 * - Link URLs are strictly allow-listed (`https:`, `http:`, `mailto:`, or safe relative paths).
 *   `javascript:`, `vbscript:`, and `data:` schemes are unconditionally rejected.
 */

export type InlineToken =
  | { type: 'text'; value: string }
  | { type: 'bold'; value: string }
  | { type: 'italic'; value: string }
  | { type: 'code'; value: string }
  | { type: 'link'; label: string; href: string };

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4; tokens: InlineToken[] }
  | { type: 'paragraph'; tokens: InlineToken[] }
  | { type: 'list'; ordered: boolean; items: InlineToken[][] }
  | { type: 'codeblock'; language: string; code: string }
  | { type: 'table'; headers: InlineToken[][]; rows: InlineToken[][][] }
  | { type: 'blockquote'; tokens: InlineToken[] };

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(input: string): string {
  return input.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

/**
 * Strips dangerous HTML blocks (`<script>...</script>`, `<style>...</style>`,
 * `<iframe>...</iframe>`, `<svg>...</svg>`) and remaining HTML tags / control bytes.
 */
export function stripDangerousHtml(raw: string): string {
  return (
    raw
      // Remove script/style/iframe/object/embed/svg elements and their contents
      .replace(/<\s*(script|style|iframe|object|embed|svg|math)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
      // Remove unclosed dangerous tags to end of line/string
      .replace(/<\s*(script|style|iframe|object|embed|svg|math)\b[^>]*>/gi, '')
      // Remove any remaining HTML tags (e.g. <img onerror=...>, <a onclick=...>)
      .replace(/<\/?[a-z][a-z0-9-]*(?:\s+[^<>]*)?\/?>/gi, '')
      // Remove HTML comments
      .replace(/<!--[\s\S]*?-->/g, '')
      // Strip inline dangerous URL schemes from raw text representations
      .replace(/\b(javascript|vbscript|data)\s*:/gi, '[blocked-scheme]:')
      // Normalize CRLF
      .replace(/\r\n/g, '\n')
  );
}

/**
 * Strictly validates a link URL against safe schemes.
 * Returns `null` for `javascript:`, `vbscript:`, `data:`, protocol-relative `//`, or invalid URLs.
 */
export function sanitizeUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  // Reject control characters and whitespace tricks (e.g. "java\tscript:")
  // eslint-disable-next-line no-control-regex
  const normalized = trimmed.replace(/[\u0000-\u001F\u007F\s]+/g, '').toLowerCase();
  if (
    normalized.startsWith('javascript:') ||
    normalized.startsWith('vbscript:') ||
    normalized.startsWith('data:') ||
    normalized.startsWith('file:') ||
    trimmed.startsWith('//')
  ) {
    return null;
  }

  // Allow safe relative paths (single leading slash, hash anchor, or simple relative)
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  if (trimmed.startsWith('#')) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Parses inline markdown (`**bold**`, `*italic*`, `` `code` ``, `[label](url)`)
 * into safe typed tokens with zero HTML injection surface.
 */
export function parseInlineMarkdown(line: string): InlineToken[] {
  const cleaned = stripDangerousHtml(line);
  const tokens: InlineToken[] = [];
  const pattern = /(\[[^\]]+\]\([^)]+\)|`[^`]+`|\*\*[^*]+\*\*|\*[^*\s][^*]*\*)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(cleaned)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: 'text', value: cleaned.slice(lastIndex, match.index) });
    }
    const raw = match[0];

    if (raw.startsWith('[') && raw.includes('](') && raw.endsWith(')')) {
      const splitIdx = raw.indexOf('](');
      const label = raw.slice(1, splitIdx);
      const rawHref = raw.slice(splitIdx + 2, -1);
      const safeHref = sanitizeUrl(rawHref);
      if (safeHref) {
        tokens.push({ type: 'link', label, href: safeHref });
      } else {
        // Dangerous URL scheme neutralised to inert label text
        tokens.push({ type: 'text', value: label });
      }
    } else if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push({ type: 'code', value: raw.slice(1, -1) });
    } else if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push({ type: 'bold', value: raw.slice(2, -2) });
    } else if (raw.startsWith('*') && raw.endsWith('*')) {
      tokens.push({ type: 'italic', value: raw.slice(1, -1) });
    } else {
      tokens.push({ type: 'text', value: raw });
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < cleaned.length) {
    tokens.push({ type: 'text', value: cleaned.slice(lastIndex) });
  }

  return tokens.length > 0 ? tokens : [{ type: 'text', value: '' }];
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

/**
 * Parses sanitized Markdown text into structured blocks rendered strictly via React elements.
 */
export function parseSafeMarkdown(input: string): MarkdownBlock[] {
  const normalized = input.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const blocks: MarkdownBlock[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block — preserved literally as inert text
    if (trimmed.startsWith('```')) {
      const language = trimmed.slice(3).trim().replace(/[^a-z0-9_-]/gi, '');
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
        codeLines.push(lines[i] ?? '');
        i += 1;
      }
      i += 1; // skip closing fence
      blocks.push({ type: 'codeblock', language, code: codeLines.join('\n') });
      continue;
    }

    // Headings (# to ####)
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1]!.length as 1 | 2 | 3 | 4;
      blocks.push({ type: 'heading', level, tokens: parseInlineMarkdown(headingMatch[2]!) });
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('> ')) {
      const quoteLines: string[] = [];
      while (i < lines.length && (lines[i] ?? '').trim().startsWith('> ')) {
        quoteLines.push((lines[i] ?? '').trim().slice(2));
        i += 1;
      }
      blocks.push({ type: 'blockquote', tokens: parseInlineMarkdown(quoteLines.join(' ')) });
      continue;
    }

    // GFM-style table
    if (
      trimmed.startsWith('|') &&
      i + 1 < lines.length &&
      /^\|[\s:|-]+\|$/.test((lines[i + 1] ?? '').trim())
    ) {
      const headers = splitTableRow(trimmed).map(parseInlineMarkdown);
      i += 2;
      const rows: InlineToken[][][] = [];
      while (i < lines.length && (lines[i] ?? '').trim().startsWith('|')) {
        rows.push(splitTableRow(lines[i] ?? '').map(parseInlineMarkdown));
        i += 1;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    // Unordered list
    if (/^[-*]\s+/.test(trimmed)) {
      const items: InlineToken[][] = [];
      while (i < lines.length && /^[-*]\s+/.test((lines[i] ?? '').trim())) {
        items.push(parseInlineMarkdown((lines[i] ?? '').trim().replace(/^[-*]\s+/, '')));
        i += 1;
      }
      blocks.push({ type: 'list', ordered: false, items });
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: InlineToken[][] = [];
      while (i < lines.length && /^\d+\.\s+/.test((lines[i] ?? '').trim())) {
        items.push(parseInlineMarkdown((lines[i] ?? '').trim().replace(/^\d+\.\s+/, '')));
        i += 1;
      }
      blocks.push({ type: 'list', ordered: true, items });
      continue;
    }

    // Paragraph (collapse contiguous plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      (lines[i] ?? '').trim() !== '' &&
      !(lines[i] ?? '').trim().startsWith('#') &&
      !(lines[i] ?? '').trim().startsWith('```') &&
      !(lines[i] ?? '').trim().startsWith('> ') &&
      !(lines[i] ?? '').trim().startsWith('|') &&
      !/^[-*]\s+/.test((lines[i] ?? '').trim()) &&
      !/^\d+\.\s+/.test((lines[i] ?? '').trim())
    ) {
      paraLines.push((lines[i] ?? '').trim());
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: 'paragraph', tokens: parseInlineMarkdown(paraLines.join(' ')) });
    } else {
      i += 1;
    }
  }

  return blocks;
}

/**
 * Sanitizes Markdown content before exporting to a downloadable `.md` file.
 * Neutralizes `<script>` blocks, HTML event handlers, and `javascript:`/`vbscript:`/`data:` links.
 */
export function sanitizeMarkdownForExport(markdown: string): string {
  const withoutHtml = stripDangerousHtml(markdown);
  return withoutHtml.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_full, label: string, url: string) => {
    const safe = sanitizeUrl(url);
    return safe ? `[${label}](${safe})` : label;
  });
}

/**
 * Neutralizes untrusted plain text (e.g., logs, diffs, chat fallback).
 */
export function sanitizeUntrustedText(raw: string): string {
  return stripDangerousHtml(raw);
}
