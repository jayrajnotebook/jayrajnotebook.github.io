import DOMPurify from 'dompurify';
import {PAGE_LIMITS} from '../types/notebook';

export const PAGE_BODY_WARN_CHARS = 45000;
export const PAGE_BODY_CRITICAL_CHARS = 58000;

const ALLOWED_TAGS = [
  'p',
  'br',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'del',
  'sub',
  'sup',
  'h1',
  'h2',
  'h3',
  'ul',
  'ol',
  'li',
  'blockquote',
  'hr',
  'a',
  'table',
  'colgroup',
  'col',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'span',
  'mark',
  'label',
  'input',
];

const ALLOWED_ATTR = [
  'href',
  'target',
  'rel',
  'style',
  'colspan',
  'rowspan',
  'data-type',
  'data-checked',
  'data-color',
  'data-indent',
  'type',
  'checked',
  'contenteditable',
];

const SAFE_STYLE_PROPS = new Set([
  'color',
  'background-color',
  'font-family',
  'font-size',
  'text-align',
  'line-height',
  'margin-left',
  'padding-left',
  'width',
  'min-width',
]);

let purifierConfigured = false;

function configurePurifier() {
  if (purifierConfigured || typeof window === 'undefined') return;
  purifierConfigured = true;

  DOMPurify.addHook('uponSanitizeAttribute', (_node, data) => {
    if (data.attrName === 'style') {
      const cleanedParts: string[] = [];
      for (const declaration of data.attrValue.split(';')) {
        const colonIdx = declaration.indexOf(':');
        if (colonIdx === -1) continue;
        const prop = declaration.slice(0, colonIdx).trim().toLowerCase();
        const val = declaration.slice(colonIdx + 1).trim();
        if (!SAFE_STYLE_PROPS.has(prop) || !val) continue;
        // Reject CSS injection attempts (url, expression, import, javascript, etc.)
        if (/url\s*\(|expression\s*\(|@import|javascript:|vbscript:|behavior:/i.test(val)) {
          continue;
        }
        cleanedParts.push(`${prop}: ${val}`);
      }
      data.attrValue = cleanedParts.join('; ');
      if (!data.attrValue) {
        data.keepAttr = false;
      }
    }
  });

  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A') {
      const href = node.getAttribute('href') ?? '';
      const safe = getSafeLinkUrl(href);
      if (safe) {
        node.setAttribute('href', safe);
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer');
      } else {
        node.removeAttribute('href');
        node.removeAttribute('target');
        node.removeAttribute('rel');
      }
    }

    if (node.tagName === 'INPUT') {
      // Allow only checklist checkboxes created by TipTap TaskItem
      if (node.getAttribute('type') !== 'checkbox') {
        node.parentNode?.removeChild(node);
        return;
      }
      // Remove any stray attributes
      for (const attr of Array.from(node.attributes)) {
        if (attr.name !== 'type' && attr.name !== 'checked') {
          node.removeAttribute(attr.name);
        }
      }
    }
  });
}

/**
 * Validates user-supplied URLs and allows only safe navigation schemes.
 * Blocks javascript:, data:, vbscript:, file:, and unknown protocols.
 */
export function getSafeLinkUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed, 'https://placeholder.invalid');
    if (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'mailto:' ||
      parsed.protocol === 'tel:'
    ) {
      // Preserve relative/root URLs as invalid for external links unless explicit scheme
      if (!/^(https?:|mailto:|tel:)/i.test(trimmed)) {
        return null;
      }
      return trimmed;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Normalizes a user-typed link string inside the Link dialog.
 * Adds https:// for bare domains like "example.com", while blocking unsafe schemes.
 */
export function normalizeLinkInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    return getSafeLinkUrl(trimmed);
  }
  if (/^[^\s]+\.[^\s]+/.test(trimmed)) {
    return getSafeLinkUrl(`https://${trimmed}`);
  }
  return null;
}

/**
 * Strict allowlist HTML sanitizer for saving, loading, and printing notebook pages.
 */
export function sanitizeNotebookHtml(html: string): string {
  if (!html) return '';
  if (typeof window === 'undefined') {
    return escapeHtml(html);
  }
  configurePurifier();
  const clean = DOMPurify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'form', 'img', 'video', 'audio'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur', 'srcdoc'],
  });
  return clean;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const KNOWN_HTML_BLOCK_RE =
  /^\s*<(p|h1|h2|h3|ul|ol|blockquote|hr|table|div)(\s|>|\/)/i;

/**
 * Detects whether a stored `page.body` string is already rich HTML from TipTap
 * versus a legacy plain-text page. Plain text containing "<" like "a < b" stays plain text.
 */
export function isProbablyHtmlBody(body: string): boolean {
  if (!body) return false;
  return KNOWN_HTML_BLOCK_RE.test(body);
}

/**
 * Converts legacy plain text (including Gujarati Unicode) safely into HTML paragraphs.
 * Already-HTML pages are sanitized and returned unchanged structurally.
 */
export function ensureNotebookHtml(body: string): string {
  if (!body) return '';
  if (isProbablyHtmlBody(body)) {
    return sanitizeNotebookHtml(body);
  }
  const normalized = body.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');
  return lines
    .map((line) => (line.length === 0 ? '<p></p>' : `<p>${escapeHtml(line)}</p>`))
    .join('');
}

/**
 * Safely extracts plain readable text from HTML (or returns plain text unchanged).
 * Preserves Gujarati characters, conjuncts, spaces, and line breaks for Search and previews.
 */
export function htmlToPlainText(body: string): string {
  if (!body) return '';
  if (!isProbablyHtmlBody(body)) return body;

  if (typeof window !== 'undefined' && typeof DOMParser !== 'undefined') {
    const parser = new DOMParser();
    const doc = parser.parseFromString(sanitizeNotebookHtml(body), 'text/html');
    // Insert line breaks / spaces around block elements so words do not merge together
    doc.querySelectorAll('br').forEach((el) => el.replaceWith('\n'));
    doc.querySelectorAll('p, h1, h2, h3, li, blockquote, tr').forEach((el) => {
      el.append('\n');
    });
    doc.querySelectorAll('td, th').forEach((el) => {
      el.append(' ');
    });
    return (doc.body.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim();
  }

  return body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Unicode-aware word count (works for English, Gujarati, Hindi, and mixed text).
 */
export function countWords(plainText: string): number {
  const trimmed = plainText.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

export interface BodySizeStatus {
  level: 'none' | 'warn' | 'critical';
  length: number;
  limit: number;
  message: string;
}

/**
 * Checks the saved HTML string length against the 60,000-character Firestore page limit.
 */
export function getBodySizeStatus(html: string): BodySizeStatus {
  const length = html.length;
  const limit = PAGE_LIMITS.bodyMaxLength;
  if (length >= PAGE_BODY_CRITICAL_CHARS) {
    return {
      level: 'critical',
      length,
      limit,
      message: `This page is near the cloud sync limit (${length.toLocaleString()} / ${limit.toLocaleString()} characters). Please start a new page so nothing gets cut off when syncing.`,
    };
  }
  if (length >= PAGE_BODY_WARN_CHARS) {
    return {
      level: 'warn',
      length,
      limit,
      message: `This page is getting large (${length.toLocaleString()} / ${limit.toLocaleString()} characters). Formatting adds extra size—consider starting a new page soon.`,
    };
  }
  return {level: 'none', length, limit, message: ''};
}
