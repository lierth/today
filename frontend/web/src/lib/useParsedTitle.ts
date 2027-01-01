import { useCallback, useEffect, useRef, useState } from 'react';
import type { Priority, QuickAddResult, QuickAddTag } from '@today/shared';
import { api } from './api';
import { translate } from './i18n';
import { flagsForPriority } from './priority';

export interface LocalHints {
  categoryName?: string;
  hashNames: string[];
  priority?: Priority;
  cleanedTitle: string;
  extraTags: QuickAddTag[];
}

/** Resolve #category name to an existing category id (best effort). */
export async function resolveCategoryIdByName(name?: string): Promise<string | undefined> {
  if (!name) return undefined;
  const cats = await api.categories().catch(() => []);
  return cats.find((c) => c.name === name)?.id;
}

/**
 * Resolve `#name` tokens against existing tags first (returning tag IDs for `POST /api/v2/items`),
 * falling back to category name matching for unmatched tokens.
 */
export async function resolveHashTargets(
  hashNames: string[],
  prefetched?: { tags: Array<{ id: string; name: string }>; categories: Array<{ id: string; name: string }> },
): Promise<{ tags: string[]; category_id?: string }> {
  if (hashNames.length === 0) return { tags: [] };
  const [tagList, catList] = prefetched
    ? [prefetched.tags, prefetched.categories]
    : await Promise.all([
        typeof api.tags === 'function' ? api.tags().catch(() => []) : Promise.resolve([]),
        typeof api.categories === 'function' ? api.categories().catch(() => []) : Promise.resolve([]),
      ]);
  const tagIds: string[] = [];
  const seenTagIds = new Set<string>();
  let category_id: string | undefined;

  for (const name of hashNames) {
    const tagHit = tagList.find((t) => t.name === name);
    if (tagHit) {
      if (!seenTagIds.has(tagHit.id)) {
        seenTagIds.add(tagHit.id);
        tagIds.push(tagHit.id);
      }
      continue;
    }
    if (!category_id) {
      const catHit = catList.find((c) => c.name === name);
      if (catHit) category_id = catHit.id;
    }
  }

  return { tags: tagIds, ...(category_id ? { category_id } : {}) };
}

/**
 * Shared NLP draft enrichment for Inbox, Matrix, Calendar, QuickAdd, and CreateItemDialog.
 * Applies `#tag`/`#category` and `!high/!med/!low` markers consistently across every creation entry.
 */
export async function buildQuickCreateFields(raw: string): Promise<{
  title: string;
  tags?: string[];
  category_id?: string;
  priority?: Priority;
  important?: boolean;
  urgent?: boolean;
  hints: LocalHints;
}> {
  const hints = extractLocalHints(raw);
  const resolved = await resolveHashTargets(hints.hashNames);
  const priFlags = hints.priority !== undefined ? flagsForPriority(hints.priority) : undefined;
  return {
    title: hints.cleanedTitle || raw.trim(),
    ...(resolved.tags.length > 0 ? { tags: resolved.tags } : {}),
    ...(resolved.category_id ? { category_id: resolved.category_id } : {}),
    ...(priFlags ?? {}),
    hints,
  };
}

export function extractLocalHints(raw: string): LocalHints {
  let working = raw;
  const extraTags: QuickAddTag[] = [];
  let categoryName: string | undefined;
  let priority: Priority | undefined;

  const priMatch = working.match(
    /(?:^|\s)(!(?:高|中|低|紧急|重要|无|high|med|medium|low|none|[0-3]))(?=\s|$)/i,
  );
  if (priMatch?.[1]) {
    const token = priMatch[1];
    const lower = token.toLowerCase();
    if (lower === '!高' || lower === '!紧急' || lower === '!high' || lower === '!3') {
      priority = 3;
      extraTags.push({ kind: 'priority', label: translate('priority.3.long'), text: token });
    } else if (
      lower === '!中' ||
      lower === '!重要' ||
      lower === '!med' ||
      lower === '!medium' ||
      lower === '!2'
    ) {
      priority = 2;
      extraTags.push({ kind: 'priority', label: translate('priority.2.long'), text: token });
    } else if (lower === '!低' || lower === '!low' || lower === '!1') {
      priority = 1;
      extraTags.push({ kind: 'priority', label: translate('priority.1.long'), text: token });
    } else {
      priority = 0;
    }
    working = working.replace(token, ' ');
  }

  const hashNames: string[] = [];
  const hashTokens: string[] = [];
  const hashRegex = /(?:^|\s)(#([^\s#]{1,20}))(?=\s|$)/g;
  let match: RegExpExecArray | null;
  while ((match = hashRegex.exec(working)) !== null) {
    if (match[1] && match[2]) {
      hashTokens.push(match[1]);
      hashNames.push(match[2]);
      extraTags.push({ kind: 'category', label: `#${match[2]}`, text: match[1] });
      if (!categoryName) categoryName = match[2];
    }
  }
  for (const token of hashTokens) {
    const idx = working.indexOf(token);
    if (idx !== -1) {
      working = `${working.slice(0, idx)} ${working.slice(idx + token.length)}`;
    }
  }

  return {
    categoryName,
    hashNames,
    priority,
    cleanedTitle: working.replace(/\s+/g, ' ').trim(),
    extraTags,
  };
}

export function useParsedTitle() {
  const [draft, setDraft] = useState('');
  const [parsed, setParsed] = useState<QuickAddResult | null>(null);
  const latest = useRef<Promise<QuickAddResult> | null>(null);

  function read(text: string) {
    setDraft(text);
    setParsed(null);
    latest.current = null;
  }

  const reading = useCallback(() => {
    if (!draft.trim()) return null;
    if (latest.current) return latest.current;
    const hints = extractLocalHints(draft);
    const request = api.parse(hints.cleanedTitle || draft).then((res) => ({
      ...res,
      tags: [...(res.tags ?? []), ...hints.extraTags],
    }));
    latest.current = request;
    void request.then(
      (result) => {
        if (latest.current === request) setParsed(result);
      },
      () => {
        if (latest.current === request) latest.current = null;
      },
    );
    return request;
  }, [draft]);

  useEffect(() => {
    if (!draft.trim()) return;
    const timer = window.setTimeout(reading, 180);
    return () => window.clearTimeout(timer);
  }, [draft, reading]);

  return { draft, read, parsed, reading };
}
