import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  CalendarDays,
  Flag,
  FolderKanban,
  Loader2,
  Plus,
  Tag as TagIcon,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { TAG_SWATCHES, type Item, type Priority, type QuickAddTag } from '@today/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { flagsForPriority, PRIORITY_OPTIONS_DESC } from '@/lib/priority';
import { keys, useCategories, useTags } from '@/lib/queries';
import { useI18n } from '@/lib/i18n';
import { getQuickDatePresets, isoDate, tomorrow } from '@/lib/schedule';
import { extractLocalHints, resolveHashTargets, useParsedTitle } from '@/lib/useParsedTitle';
import { api, formatUserError } from '@/lib/api';

export interface QuickAddProps {
  placeholder?: string;
  autoFocus?: boolean;
  onSaved?: (item?: Item) => void;
  onSubmit?: (text: string, tags: QuickAddTag[]) => Promise<void> | void;
  className?: string;
}

const MAX_PASTE_LINES = 30;

function getActiveHashToken(value: string, cursor: number): {
  start: number;
  end: number;
  query: string;
} | null {
  const before = value.slice(0, cursor);
  const match = before.match(/(^|\s)#([^#\s]*)$/);
  if (!match) return null;
  const full = match[0];
  const hashIdx = before.length - full.length + (match[1]?.length ?? 0);
  return {
    start: hashIdx,
    end: cursor,
    query: match[2] ?? '',
  };
}

export function QuickAdd({ placeholder, autoFocus, onSaved, onSubmit, className }: QuickAddProps) {
  const queryClient = useQueryClient();
  const tagsQuery = useTags();
  const categoriesQuery = useCategories();
  const categories = categoriesQuery.data ?? [];

  const { t } = useI18n();
  const { draft, read, parsed } = useParsedTitle();
  const localHints = draft.trim() ? extractLocalHints(draft) : null;
  const serverTags = (parsed?.tags ?? []).filter(
    (t) => t.kind !== 'category' && t.kind !== 'priority',
  );
  const tags: QuickAddTag[] = [...serverTags, ...(localHints?.extraTags ?? [])];

  const [busy, setBusy] = useState(false);
  const [composing, setComposing] = useState(false);
  const [error, setError] = useState('');
  const [cursorPos, setCursorPos] = useState(0);
  const [suggestDismissed, setSuggestDismissed] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const [creatingTag, setCreatingTag] = useState(false);

  // Inline notes (Shift+Enter)
  const [notesOpen, setNotesOpen] = useState(false);
  const [notes, setNotes] = useState('');
  const notesRef = useRef<HTMLTextAreaElement | null>(null);

  // Manual quick-pick overrides
  const [manualDate, setManualDate] = useState<string>('');
  const [manualPriority, setManualPriority] = useState<Priority | null>(null);
  const [manualCategoryId, setManualCategoryId] = useState<string | null>(null);
  const [dateOpen, setDateOpen] = useState(false);
  const [priOpen, setPriOpen] = useState(false);
  const [catOpen, setCatOpen] = useState(false);

  // Multi-line paste auto-split
  const [pasteLines, setPasteLines] = useState<string[]>([]);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const saving = useRef(false);

  const quickDates = getQuickDatePresets().filter((preset) => preset.id !== 'none');
  const todayKey = quickDates[0]!.date;
  const tomorrowKey = quickDates[1]!.date;

  const activePriMeta =
    manualPriority !== null
      ? PRIORITY_OPTIONS_DESC.find((p) => p.value === manualPriority) ?? null
      : null;
  const activeCatName =
    manualCategoryId !== null
      ? categories.find((c) => c.id === manualCategoryId)?.name ??
        (manualCategoryId === '' ? t('common.uncategorized') : '')
      : '';

  const hashToken = useMemo(
    () => (suggestDismissed ? null : getActiveHashToken(draft, cursorPos)),
    [draft, cursorPos, suggestDismissed],
  );

  const tagSuggestions = useMemo(() => {
    if (!hashToken) return [];
    const list = tagsQuery.data ?? [];
    const q = hashToken.query.trim().toLowerCase();
    if (!q) return list.slice(0, 8);
    return list.filter((t) => t.name.toLowerCase().includes(q)).slice(0, 8);
  }, [hashToken, tagsQuery.data]);

  const trimmedQuery = hashToken?.query.trim() ?? '';
  const hasExactMatch = Boolean(
    trimmedQuery &&
      (tagsQuery.data ?? []).some((t) => t.name.toLowerCase() === trimmedQuery.toLowerCase()),
  );
  const canCreateTag = Boolean(hashToken && trimmedQuery && !hasExactMatch);
  const optionCount = tagSuggestions.length + (canCreateTag ? 1 : 0);
  const popoverOpen = Boolean(hashToken && optionCount > 0);

  useEffect(() => {
    setActiveIdx(0);
  }, [hashToken?.query, optionCount]);

  const applyTagName = (tagName: string) => {
    if (!hashToken) return;
    const replacement = `#${tagName} `;
    const next = `${draft.slice(0, hashToken.start)}${replacement}${draft.slice(hashToken.end)}`;
    const nextCursor = hashToken.start + replacement.length;
    read(next);
    setCursorPos(nextCursor);
    setSuggestDismissed(false);
    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange?.(nextCursor, nextCursor);
    });
  };

  const handleSelectOption = async (idx: number) => {
    if (!hashToken) return;
    if (idx < tagSuggestions.length) {
      const tag = tagSuggestions[idx];
      if (tag) applyTagName(tag.name);
      return;
    }
    if (canCreateTag && !creatingTag) {
      setCreatingTag(true);
      try {
        const createdTag = await api.createTag(trimmedQuery, TAG_SWATCHES[0]);
        await queryClient.invalidateQueries({ queryKey: keys.tags });
        applyTagName(createdTag.name || trimmedQuery);
      } catch (err) {
        toast.error(formatUserError(err));
      } finally {
        setCreatingTag(false);
      }
    }
  };

  const dropTag = (tag: QuickAddTag) => {
    const at = draft.indexOf(tag.text);
    const next = at < 0 ? draft : `${draft.slice(0, at)}${draft.slice(at + tag.text.length)}`;
    read(next.replace(/\s+/g, ' ').trim());
  };

  const resetManualMeta = () => {
    setManualDate('');
    setManualPriority(null);
    setManualCategoryId(null);
    setNotes('');
    setNotesOpen(false);
  };

  const save = async () => {
    if (!draft.trim() || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      let created: Item | undefined;
      if (onSubmit) {
        await onSubmit(draft.trim(), tags);
      } else {
        const hints = extractLocalHints(draft);
        const fresh = parsed !== null && serverTags.length > 0;
        const resolved = await resolveHashTargets(hints.hashNames);
        const matchedCategoryId =
          manualCategoryId !== null ? manualCategoryId : resolved.category_id;
        const chosenPriority =
          manualPriority !== null ? manualPriority : hints.priority;
        const priFlags =
          chosenPriority !== undefined ? flagsForPriority(chosenPriority) : undefined;
        const desc = notes.trim();
        created = await api.create({
          raw: hints.cleanedTitle || draft,
          parsed: fresh,
          title: fresh ? parsed.title || hints.cleanedTitle || draft : hints.cleanedTitle || draft,
          date: manualDate || (fresh ? parsed.date : ''),
          time: fresh ? parsed.time : '',
          rrule: fresh ? parsed.rrule : '',
          ...(desc ? { description: desc } : {}),
          ...(resolved.tags.length > 0 ? { tags: resolved.tags } : {}),
          ...(matchedCategoryId ? { category_id: matchedCategoryId } : {}),
          ...(priFlags ?? {}),
        });
        if (!onSaved && created?.date_local) {
          const curToday = isoDate(new Date());
          const curTomorrow = tomorrow(curToday);
          if (created.date_local !== curToday) {
            toast.success(
              created.date_local === curTomorrow
                ? t('quickAdd.addedTomorrowDate', { date: created.date_local })
                : t('quickAdd.addedDate', { date: created.date_local }),
            );
          }
        }
      }
      read('');
      setCursorPos(0);
      setSuggestDismissed(false);
      resetManualMeta();
      onSaved?.(created);
    } catch (err) {
      setError(formatUserError(err));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  const handleSplitPaste = async () => {
    if (pasteLines.length === 0 || saving.current) return;
    const lines = [...pasteLines];
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      const hasAnyHash = lines.some((l) => l.includes('#'));
      const prefetched = hasAnyHash
        ? {
            tags: await (typeof api.tags === 'function' ? api.tags().catch(() => []) : Promise.resolve([])),
            categories: await (
              typeof api.categories === 'function' ? api.categories().catch(() => []) : Promise.resolve([])
            ),
          }
        : undefined;
      for (const line of lines) {
        const hints = extractLocalHints(line);
        const resolved = await resolveHashTargets(hints.hashNames, prefetched);
        const chosenPriority = manualPriority !== null ? manualPriority : hints.priority;
        const linePriFlags =
          chosenPriority !== undefined ? flagsForPriority(chosenPriority) : undefined;
        const lineCategoryId = manualCategoryId !== null ? manualCategoryId : resolved.category_id;
        await api.create({
          title: hints.cleanedTitle || line,
          raw: hints.cleanedTitle || line,
          date: manualDate || '',
          ...(resolved.tags.length > 0 ? { tags: resolved.tags } : {}),
          ...(lineCategoryId ? { category_id: lineCategoryId } : {}),
          ...(linePriFlags ?? {}),
        });
      }
      setPasteLines([]);
      resetManualMeta();
      toast.success(t('quickAdd.createdMany', { count: lines.length }));
      onSaved?.();
    } catch (err) {
      setError(formatUserError(err));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  const handleMergePaste = () => {
    const merged = pasteLines.join(' ');
    const next = draft.trim() ? `${draft.trim()} ${merged}` : merged;
    read(next);
    setCursorPos(next.length);
    setPasteLines([]);
    inputRef.current?.focus();
  };

  const hasManualMeta = Boolean(manualDate || manualPriority !== null || manualCategoryId !== null);

  return (
    <div className={cn('relative flex flex-col gap-1.5', className)}>
      <div className="quick-bar flex flex-col overflow-hidden transition-[border-color,background-color] duration-[220ms] ease-[var(--ease-out)] focus-within:border-[var(--accent)]">
        <div className="flex h-11 items-center gap-1.5 pr-1.5 pl-3">
          <input
            ref={inputRef}
            aria-label={t('quickAdd.inputAria')}
            autoFocus={autoFocus}
            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-[var(--fg)] outline-none placeholder:text-[var(--muted)] md:text-[13px]"
            placeholder={placeholder ?? t('quickAdd.inputAria')}
            value={draft}
            onChange={(e) => {
              read(e.target.value);
              setCursorPos(e.target.selectionStart ?? e.target.value.length);
              setSuggestDismissed(false);
            }}
            onClick={(e) => setCursorPos(e.currentTarget.selectionStart ?? draft.length)}
            onKeyUp={(e) => {
              if (!['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(e.key)) {
                setCursorPos(e.currentTarget.selectionStart ?? draft.length);
              }
            }}
            onPaste={(e) => {
              const text = e.clipboardData?.getData('text') ?? '';
              if (!text.includes('\n') && !text.includes('\r')) return;
              const lines = text
                .split(/\r?\n/)
                .map((l) => l.trim())
                .filter(Boolean);
              if (lines.length >= 2) {
                e.preventDefault();
                setPasteLines(lines.slice(0, MAX_PASTE_LINES));
              }
            }}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            onKeyDown={(e) => {
              const ime = composing || e.nativeEvent.isComposing || e.keyCode === 229;
              if (popoverOpen && !ime) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setActiveIdx((i) => (i + 1) % optionCount);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActiveIdx((i) => (i - 1 + optionCount) % optionCount);
                  return;
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setSuggestDismissed(true);
                  return;
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSelectOption(activeIdx);
                  return;
                }
              }
              if (e.key === 'Enter' && !ime) {
                e.preventDefault();
                if (e.shiftKey) {
                  setNotesOpen(true);
                  window.requestAnimationFrame(() => notesRef.current?.focus());
                  return;
                }
                void save();
              }
            }}
          />

          {/* Subtle quick-pick icon controls */}
          <div className="flex shrink-0 items-center gap-0.5">
            <Popover open={dateOpen} onOpenChange={setDateOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label={t('quickAdd.setDateAria')}
                  title={
                    manualDate
                      ? t('quickAdd.dateTitle', { date: manualDate })
                      : t('quickAdd.setDateAria')
                  }
                  className={cn(
                    'grid size-7 place-items-center rounded-[7px] transition-colors hover:bg-[var(--surface-2)]',
                    manualDate ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--muted)]',
                  )}
                >
                  <CalendarDays className="size-3.5" />
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-[244px] space-y-2 p-2.5">
                <div className="grid grid-cols-3 gap-1">
                  {quickDates.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setManualDate(opt.date);
                        setDateOpen(false);
                      }}
                      className={cn(
                        'h-7 rounded-[7px] text-[12px] font-medium transition-colors',
                        manualDate === opt.date
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'bg-[var(--surface-2)] text-[var(--fg-2)] hover:bg-[var(--pill-hover)]',
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <DatePicker
                  ariaLabel={t('quickAdd.pickDate')}
                  placeholder={t('quickAdd.pickDate')}
                  value={manualDate}
                  onChange={(next) => {
                    setManualDate(next);
                    setDateOpen(false);
                  }}
                />
                {manualDate && (
                  <button
                    type="button"
                    onClick={() => {
                      setManualDate('');
                      setDateOpen(false);
                    }}
                    className="w-full rounded-[6px] py-1 text-center text-[11.5px] text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
                  >
                    {t('quickAdd.clearDate')}
                  </button>
                )}
              </PopoverContent>
            </Popover>

            <Popover open={priOpen} onOpenChange={setPriOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label={t('quickAdd.setPriorityAria')}
                  title={
                    activePriMeta
                      ? t('priority.title', { label: activePriMeta.label })
                      : t('quickAdd.setPriorityAria')
                  }
                  className={cn(
                    'grid size-7 place-items-center rounded-[7px] transition-colors hover:bg-[var(--surface-2)]',
                    activePriMeta ? 'bg-[var(--surface-2)]' : 'text-[var(--muted)]',
                  )}
                  style={activePriMeta ? { color: activePriMeta.colorVar } : undefined}
                >
                  <Flag className="size-3.5" />
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-[136px] space-y-0.5 p-1.5">
                {PRIORITY_OPTIONS_DESC.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() => {
                      setManualPriority(p.value);
                      setPriOpen(false);
                    }}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-left text-[12.5px] transition-colors hover:bg-[var(--surface-2)]',
                      manualPriority === p.value && 'bg-[var(--surface-2)] font-semibold',
                    )}
                  >
                    <Flag className="size-3.5" style={{ color: p.colorVar }} />
                    <span>{p.longLabel}</span>
                  </button>
                ))}
              </PopoverContent>
            </Popover>

            <Popover open={catOpen} onOpenChange={setCatOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label={t('quickAdd.selectListAria')}
                  title={
                    activeCatName
                      ? t('quickAdd.listTitle', { name: activeCatName })
                      : t('quickAdd.selectListAria')
                  }
                  className={cn(
                    'grid size-7 place-items-center rounded-[7px] transition-colors hover:bg-[var(--surface-2)]',
                    manualCategoryId !== null
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'text-[var(--muted)]',
                  )}
                >
                  <FolderKanban className="size-3.5" />
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="max-h-56 w-[160px] space-y-0.5 overflow-y-auto p-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setManualCategoryId('');
                    setCatOpen(false);
                  }}
                  className={cn(
                    'flex w-full items-center rounded-[7px] px-2 py-1.5 text-left text-[12.5px] transition-colors hover:bg-[var(--surface-2)]',
                    manualCategoryId === '' && 'font-semibold text-[var(--accent)]',
                  )}
                >
                  {t('common.uncategorized')}
                </button>
                {categories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      setManualCategoryId(cat.id);
                      setCatOpen(false);
                    }}
                    className={cn(
                      'flex w-full items-center truncate rounded-[7px] px-2 py-1.5 text-left text-[12.5px] transition-colors hover:bg-[var(--surface-2)]',
                      manualCategoryId === cat.id && 'font-semibold text-[var(--accent)]',
                    )}
                  >
                    {cat.name}
                  </button>
                ))}
              </PopoverContent>
            </Popover>
          </div>

          {busy ? (
            <Loader2 className="mr-1 size-4 shrink-0 spinning text-[var(--muted)]" />
          ) : draft.trim() ? (
            <Button
              type="button"
              size="xs"
              className="panel-stage h-7 shrink-0 px-2.5"
              onClick={() => void save()}
            >
              {t('common.add')}
            </Button>
          ) : null}
        </div>

        {/* Inline notes expanded via Shift+Enter */}
        {notesOpen && (
          <div className="border-t border-[var(--line-2)] px-3 py-1.5">
            <textarea
              ref={notesRef}
              autoFocus
              rows={2}
              aria-label={t('quickAdd.noteAria')}
              placeholder={t('quickAdd.notePlaceholder')}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              onKeyDown={(e) => {
                const ime = composing || e.nativeEvent.isComposing || e.keyCode === 229;
                if (e.key === 'Escape') {
                  e.preventDefault();
                  if (!notes.trim()) setNotesOpen(false);
                  inputRef.current?.focus();
                  return;
                }
                if (e.key === 'Enter' && !e.shiftKey && !ime) {
                  e.preventDefault();
                  void save();
                }
              }}
              className="w-full resize-none bg-transparent text-[12.5px] leading-relaxed text-[var(--fg-2)] outline-none placeholder:text-[var(--faint)]"
            />
          </div>
        )}
      </div>

      {/* Multi-line paste split prompt */}
      {pasteLines.length > 0 && (
        <div
          role="region"
          aria-label={t('quickAdd.pasteRegionAria')}
          className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--accent-line)] bg-[var(--accent-soft)]/50 px-3 py-2 text-[12px]"
        >
          <span className="font-medium text-[var(--fg)]">
            {t('quickAdd.pasteDetected', { count: pasteLines.length })}
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              disabled={busy}
              onClick={() => void handleSplitPaste()}
            >
              {t('quickAdd.pasteSplit', { count: pasteLines.length })}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={handleMergePaste}
            >
              {t('quickAdd.pasteMerge')}
            </Button>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={t('quickAdd.pasteCancelAria')}
              onClick={() => setPasteLines([])}
            >
              <X className="size-3.5" />
            </Button>
          </div>
        </div>
      )}

      {popoverOpen && (
        <div
          role="listbox"
          aria-label={t('quickAdd.tagSuggestAria')}
          className="absolute top-[48px] left-0 z-40 w-[min(280px,100%)] overflow-hidden rounded-[10px] border border-[var(--line-strong)] bg-[var(--popover-bg)] p-1 shadow-[var(--shadow-popover)]"
        >
          {tagSuggestions.map((tag, idx) => (
            <button
              key={tag.id}
              type="button"
              role="option"
              aria-selected={activeIdx === idx}
              onMouseDown={(e) => {
                e.preventDefault();
                void handleSelectOption(idx);
              }}
              className={cn(
                'flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[12.5px] transition-colors',
                activeIdx === idx
                  ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                  : 'text-[var(--fg)] hover:bg-[var(--surface-2)]',
              )}
            >
              <span
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: tag.color || 'var(--muted)' }}
              />
              <span className="truncate">#{tag.name}</span>
            </button>
          ))}
          {canCreateTag && (
            <button
              type="button"
              role="option"
              disabled={creatingTag}
              aria-selected={activeIdx === tagSuggestions.length}
              onMouseDown={(e) => {
                e.preventDefault();
                void handleSelectOption(tagSuggestions.length);
              }}
              className={cn(
                'flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[12.5px] transition-colors',
                activeIdx === tagSuggestions.length
                  ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                  : 'text-[var(--fg-2)] hover:bg-[var(--surface-2)]',
              )}
            >
              {creatingTag ? (
                <Loader2 className="size-3.5 shrink-0 spinning" />
              ) : (
                <Plus className="size-3.5 shrink-0 text-[var(--accent)]" />
              )}
              <TagIcon className="size-3 shrink-0 text-[var(--muted)]" />
              <span className="truncate">
                {t('quickAdd.createTag', { name: trimmedQuery })}
              </span>
            </button>
          )}
        </div>
      )}

      {(tags.length > 0 || hasManualMeta) && (
        <div
          className="panel-stage flex flex-wrap items-center gap-1"
          aria-label={t('quickAdd.recognizedTagsAria')}
        >
          {manualDate && (
            <Badge
              variant="secondary"
              className="h-[22px] gap-1 rounded-full bg-[var(--accent-soft)] px-2 text-[11px] font-normal text-[var(--accent)]"
            >
              {manualDate === todayKey
                ? t('common.today')
                : manualDate === tomorrowKey
                  ? t('common.tomorrow')
                  : manualDate}
              <button
                type="button"
                aria-label={t('quickAdd.clearDateAria')}
                className="grid size-[15px] place-items-center rounded-full hover:bg-[var(--pill-hover)]"
                onClick={() => setManualDate('')}
              >
                <span aria-hidden className="text-[11px] leading-none">×</span>
              </button>
            </Badge>
          )}
          {activePriMeta && (
            <Badge
              variant="secondary"
              className="h-[22px] gap-1 rounded-full bg-[var(--surface-2)] px-2 text-[11px] font-normal"
              style={{ color: activePriMeta.colorVar }}
            >
              {t('priority.badge', { label: activePriMeta.label })}
              <button
                type="button"
                aria-label={t('quickAdd.clearPriorityAria')}
                className="grid size-[15px] place-items-center rounded-full hover:bg-[var(--pill-hover)]"
                onClick={() => setManualPriority(null)}
              >
                <span aria-hidden className="text-[11px] leading-none">×</span>
              </button>
            </Badge>
          )}
          {activeCatName && (
            <Badge
              variant="secondary"
              className="h-[22px] gap-1 rounded-full bg-[var(--q2-soft)] px-2 text-[11px] font-normal text-[var(--q2)]"
            >
              {activeCatName}
              <button
                type="button"
                aria-label={t('quickAdd.clearListAria')}
                className="grid size-[15px] place-items-center rounded-full hover:bg-[var(--pill-hover)]"
                onClick={() => setManualCategoryId(null)}
              >
                <span aria-hidden className="text-[11px] leading-none">×</span>
              </button>
            </Badge>
          )}
          {tags.map((tag) => (
            <Badge
              key={`${tag.kind}:${tag.text}`}
              variant="secondary"
              className={cn(
                'h-[22px] gap-1 rounded-full px-2 text-[11px] font-normal',
                tag.kind === 'repeat'
                  ? 'bg-[var(--pill)] text-[var(--fg-2)]'
                  : tag.kind === 'category'
                    ? 'bg-[var(--q2-soft)] text-[var(--q2)]'
                    : tag.kind === 'priority'
                      ? 'bg-[var(--q1-soft)] text-[var(--q1)]'
                      : 'bg-[var(--accent-soft)] text-[var(--accent)]',
              )}
            >
              {tag.label}
              <button
                type="button"
                title={t('quickAdd.removeTagTitle')}
                aria-label={t('quickAdd.removeTagAria', { label: tag.label })}
                className="grid size-[15px] place-items-center rounded-full hover:bg-[var(--pill-hover)]"
                onClick={() => dropTag(tag)}
              >
                <span aria-hidden className="text-[11px] leading-none">
                  ×
                </span>
              </button>
            </Badge>
          ))}
          {tags.length > 0 && (
            <span className="ml-1 text-[10.5px] text-[var(--faint)]">
              {t('quickAdd.removeTagHint')}
            </span>
          )}
        </div>
      )}
      {error ? (
        <p role="alert" className="text-[11.5px] text-[var(--error)] select-text">
          {error}
        </p>
      ) : null}
    </div>
  );
}
