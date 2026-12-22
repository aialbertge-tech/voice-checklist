(function (global) {
  'use strict';

  /**
   * Splits dictated or typed Russian text into clean checklist items.
   * Separators: commas, newlines, semicolons, sentence dots/!/?/…,
   * and conjunctions: «а также», «и еще»/«и ещё», «а еще»/«а ещё», «еще»/«ещё», «плюс», «и».
   *
   * Note: avoids JS regex lookbehinds for broad mobile Safari/WebKit compatibility.
   */
  const BULLET_PREFIX_RE = /^\s*(?:[-*•–—]\s*|\[\s?[xX✓✔]?\s?\]\s*|\d{1,3}[.)]\s*)+/;
  const NON_DECIMAL_DOT_RE = /(\d)\.(\d)/g;
  const DECIMAL_SENTINEL = '\uE000';

  // Whole-word conjunction matcher (handles Cyrillic safely without \b)
  const CONJUNCTION_RE = /(^|[\s,;.!?…—–\-]+)(?:а\s+также|и\s+ещ[её]|а\s+ещ[её]|ещ[её]|плюс|и)(?=[\s,;.!?…—–\-]+|$)/giu;

  function cleanItem(raw) {
    let text = raw
      .replace(new RegExp(DECIMAL_SENTINEL, 'g'), '.')
      .replace(/\s+/g, ' ')
      .trim();

    // Strip leading/trailing punctuation and dashes
    text = text.replace(/^[\s,;.!?…—–\-:()]+/, '').replace(/[\s,;.…—–\-:]+$/, '').trim();

    if (!text) return '';

    // Filter out lone conjunction leftovers or purely punctuation tokens
    if (/^(?:а\s+также|также|ещ[её]|плюс|и|а|ну|да)$/iu.test(text)) {
      return '';
    }

    // Capitalize the first character
    const first = text.charAt(0).toUpperCase();
    return first + text.slice(1);
  }

  function splitByConjunctions(segment) {
    let normalized = segment;
    let prev;
    // Loop so adjacent conjunctions (e.g. "и еще и") all split cleanly
    do {
      prev = normalized;
      normalized = normalized.replace(CONJUNCTION_RE, '$1\n');
    } while (normalized !== prev);

    return normalized.split('\n');
  }

  function parseChecklistText(input) {
    if (!input || typeof input !== 'string') return [];

    const lines = input.replace(/\r\n?/g, '\n').split('\n');
    const results = [];

    for (const rawLine of lines) {
      let line = rawLine.trim();
      if (!line) continue;

      // Strip leading markdown/list markers like "- [ ] ", "1. ", "• "
      line = line.replace(BULLET_PREFIX_RE, '').trim();
      if (!line) continue;

      // Protect decimal numbers like "1.5" or "2.0"
      line = line.replace(NON_DECIMAL_DOT_RE, `$1${DECIMAL_SENTINEL}$2`);

      // Split by strong separators first: commas, semicolons, dots, !, ?, ellipsis
      const primaryParts = line.split(/[,;.!?…]+/);

      for (const part of primaryParts) {
        const subParts = splitByConjunctions(part);
        for (const sub of subParts) {
          const item = cleanItem(sub);
          if (item) {
            results.push(item);
          }
        }
      }
    }

    return results;
  }

  function formatChecklistMarkdown(items, title) {
    const lines = [];
    if (title && title.trim()) {
      lines.push(title.trim());
      lines.push('');
    }
    const active = items.filter((i) => !i.done);
    const done = items.filter((i) => i.done);
    for (const item of [...active, ...done]) {
      lines.push(`${item.done ? '- [x]' : '- [ ]'} ${item.text}`);
    }
    return lines.join('\n');
  }

  function pluralizeRu(count, one, few, many) {
    const mod10 = Math.abs(count) % 10;
    const mod100 = Math.abs(count) % 100;
    if (mod100 >= 11 && mod100 <= 19) return many;
    if (mod10 === 1) return one;
    if (mod10 >= 2 && mod10 <= 4) return few;
    return many;
  }

  function formatItemsCount(count) {
    return `${count} ${pluralizeRu(count, 'пункт', 'пункта', 'пунктов')}`;
  }

  const api = {
    parseChecklistText,
    formatChecklistMarkdown,
    pluralizeRu,
    formatItemsCount,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    global.ChecklistParser = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
