import { useState } from 'react';
import { Bell, Inbox, Plus, Tag, X } from 'lucide-react';
import { toast } from 'sonner';
import type { Priority, QuadrantKey } from '@today/shared';
import { api, formatUserError } from '@/lib/api';
import { useTags } from '@/lib/queries';
import { translate, useI18n } from '@/lib/i18n';
import { useQueryClient } from '@tanstack/react-query';
import { flagsForQuadrant, itemQuadrant, QUADRANT_META, QUADRANT_ORDER } from '@/lib/priority';
import { Button } from './ui/button';
import { Collapsible } from './ui/collapsible';
import { DateTimePicker } from './ui/date-time-picker';
import { Input } from './ui/input';
import { TAG_SWATCHES } from '@today/shared';
import { cn } from '@/lib/utils';

const STAMP_LABELS: Record<QuadrantKey, { title: string; sub: string }> = {
  q1: { get title() { return translate('meta.q1Title'); }, get sub() { return translate('meta.q1Sub'); } },
  q2: { get title() { return translate('meta.q2Title'); }, get sub() { return translate('meta.q2Sub'); } },
  q3: { get title() { return translate('meta.q3Title'); }, get sub() { return translate('meta.q3Sub'); } },
  q4: { get title() { return translate('meta.q4Title'); }, get sub() { return translate('meta.q4Sub'); } },
};

function isoToLocalInput(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function localInputToIso(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

export interface TaskMetaValues {
  priority: Priority;
  important: boolean;
  urgent: boolean;
  inbox: boolean;
  reminder_at: string | null;
  tag_ids: string[];
}

export function TaskMetaFields({
  values,
  onChange,
  showInboxToggle = true,
}: {
  values: TaskMetaValues;
  onChange: (patch: Partial<TaskMetaValues>) => void;
  showInboxToggle?: boolean;
}) {
  const { t } = useI18n();
  const tagsQuery = useTags();
  const client = useQueryClient();
  const [showReminder, setShowReminder] = useState(Boolean(values.reminder_at));
  const [showTags, setShowTags] = useState(values.tag_ids.length > 0);
  const [addingTag, setAddingTag] = useState(false);
  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState<string>(TAG_SWATCHES[0]!);
  const [tagBusy, setTagBusy] = useState(false);

  const quad = itemQuadrant(values);
  const tags = tagsQuery.data ?? [];
  const reminderOpen = showReminder || Boolean(values.reminder_at);
  const tagsOpen = showTags || values.tag_ids.length > 0 || addingTag;

  const selectQuadrant = (q: QuadrantKey) => {
    onChange(flagsForQuadrant(q));
  };

  const toggleTag = (id: string) => {
    const next = values.tag_ids.includes(id)
      ? values.tag_ids.filter((t) => t !== id)
      : [...values.tag_ids, id];
    onChange({ tag_ids: next });
  };

  const createTag = async () => {
    const name = newTagName.trim();
    if (!name || tagBusy) return;
    setTagBusy(true);
    try {
      const created = await api.createTag(name, newTagColor);
      await client.invalidateQueries({ queryKey: ['tags'] });
      onChange({ tag_ids: [...values.tag_ids, created.id] });
      setNewTagName('');
      setAddingTag(false);
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setTagBusy(false);
    }
  };

  const setReminderPreset = (offsetHours: number) => {
    const d = new Date(Date.now() + offsetHours * 3600 * 1000);
    d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0);
    onChange({ reminder_at: d.toISOString() });
  };

  return (
    <div className="rounded-[8px] border border-[var(--line)] bg-[var(--card-2)] p-3">
      {/* Unified 4-way priority & quadrant stamp selector */}
      <div
        className="grid grid-cols-2 gap-1.5"
        role="radiogroup"
        aria-label={t('meta.priorityGroupAria')}
      >
        {QUADRANT_ORDER.map((q) => {
          const meta = QUADRANT_META[q];
          const label = STAMP_LABELS[q];
          const active = quad === q;
          return (
            <button
              key={q}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => selectQuadrant(q)}
              className={cn(
                'flex items-center gap-2 rounded-[6px] border px-2.5 py-1.5 text-left transition-[border-color,background-color,color] duration-[var(--dur-fast)]',
                active
                  ? 'font-semibold text-[var(--fg)]'
                  : 'border-[var(--line)] bg-[var(--surface)] text-[var(--fg-2)] hover:border-[var(--line-strong)] hover:text-[var(--fg)]',
              )}
              style={
                active
                  ? {
                      borderColor: meta.colorVar,
                      backgroundColor: meta.softVar,
                    }
                  : undefined
              }
            >
              <span
                className="size-2.5 shrink-0 rounded-[2px]"
                style={{ backgroundColor: meta.colorVar }}
              />
              <span className="min-w-0 truncate text-[12px]">
                {label.title} · <span className="font-normal opacity-85">{label.sub}</span>
              </span>
            </button>
          );
        })}
      </div>

      {/* Compact progressive disclosure pill row */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[var(--line-2)] pt-2.5">
        {showInboxToggle && (
          <button
            type="button"
            onClick={() => onChange({ inbox: !values.inbox })}
            className={cn(
              'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-medium transition-colors',
              values.inbox
                ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--ink-fg)]'
                : 'border-[var(--line)] bg-[var(--surface)] text-[var(--fg-2)] hover:text-[var(--fg)]',
            )}
          >
            <Inbox className="size-3.5" />
            {t('common.inbox')}
          </button>
        )}

        {!reminderOpen && (
          <button
            type="button"
            onClick={() => setShowReminder(true)}
            className="inline-flex h-7 items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface)] px-2.5 text-[12px] font-medium text-[var(--fg-2)] transition-colors hover:border-[var(--line-strong)] hover:text-[var(--fg)]"
          >
            <Bell className="size-3" />
            {t('meta.addReminder')}
          </button>
        )}

        {!tagsOpen && (
          <button
            type="button"
            onClick={() => setShowTags(true)}
            className="inline-flex h-7 items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface)] px-2.5 text-[12px] font-medium text-[var(--fg-2)] transition-colors hover:border-[var(--line-strong)] hover:text-[var(--fg)]"
          >
            <Tag className="size-3" />
            {t('meta.addTag')}
          </button>
        )}
      </div>

      {/* Expanded Reminder */}
      <Collapsible open={reminderOpen} className="data-[open=true]:mt-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 border-t border-[var(--line-2)] pt-2.5">
            <Bell className="size-3.5 shrink-0 text-[var(--muted)]" />
            <DateTimePicker
              ariaLabel={t('meta.reminderTime')}
              value={isoToLocalInput(values.reminder_at)}
              onChange={(v) => onChange({ reminder_at: localInputToIso(v) })}
              className="min-w-0 flex-1"
            />
            {values.reminder_at ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                aria-label={t('meta.clearReminderAria')}
                onClick={() => {
                  onChange({ reminder_at: null });
                  setShowReminder(false);
                }}
              >
                <X className="size-3" />
              </Button>
            ) : (
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => setReminderPreset(1)}
                >
                  {t('meta.inOneHour')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => setReminderPreset(24)}
                >
                  {t('meta.tomorrowSameTime')}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  aria-label={t('meta.collapseReminderAria')}
                  onClick={() => setShowReminder(false)}
                >
                  <X className="size-3" />
                </Button>
              </div>
            )}
          </div>
      </Collapsible>

      {/* Expanded Tags */}
      <Collapsible open={tagsOpen} className="data-[open=true]:mt-2.5">
        <div className="space-y-1.5 border-t border-[var(--line-2)] pt-2.5">
            <div className="flex items-center justify-between">
              <span className="section-title">{t('nav.tags')}</span>
              <button
                type="button"
                onClick={() => setAddingTag((v) => !v)}
                className="inline-flex items-center gap-0.5 text-[11.5px] font-medium text-[var(--accent)] hover:underline"
              >
                <Plus className="size-3" />
                {t('nav.newTag')}
              </button>
            </div>
            {tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {tags.map((tag) => {
                  const active = values.tag_ids.includes(tag.id);
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      onClick={() => toggleTag(tag.id)}
                      className={cn(
                        'inline-flex h-6 items-center gap-1.5 rounded-[4px] border px-2 text-[11.5px] transition-colors duration-[200ms]',
                        active
                          ? 'border-[var(--ink)] bg-[var(--ink)] font-medium text-[var(--ink-fg)]'
                          : 'border-[var(--line)] bg-[var(--surface)] text-[var(--fg-2)] hover:text-[var(--fg)]',
                      )}
                    >
                      <span
                        className="size-1.5 rounded-full"
                        style={{
                          backgroundColor: active ? 'var(--ink-fg)' : tag.color || 'var(--muted)',
                        }}
                      />
                      {tag.name}
                    </button>
                  );
                })}
              </div>
            )}
            <Collapsible open={addingTag}>
              <div className="flex flex-col gap-2 pt-1.5">
                  <div className="flex items-center gap-1.5">
                    <Input
                      aria-label={t('meta.newTagNameAria')}
                      placeholder={t('meta.newTagPlaceholder')}
                      value={newTagName}
                      onChange={(e) => setNewTagName(e.target.value)}
                      className="h-8 min-w-0 flex-1 text-[12.5px]"
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void createTag();
                        }
                      }}
                    />
                    <Button
                      type="button"
                      size="xs"
                      className="h-8 shrink-0 px-2.5"
                      disabled={!newTagName.trim() || tagBusy}
                      onClick={() => void createTag()}
                    >
                      {t('common.add')}
                    </Button>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="shrink-0 text-[12px] text-[var(--muted)]">
                      {t('common.color')}
                    </span>
                    <div
                      className="flex items-center gap-3"
                      role="radiogroup"
                      aria-label={t('meta.tagColorGroupAria')}
                    >
                      {TAG_SWATCHES.map((c) => (
                        <button
                          key={c}
                          type="button"
                          role="radio"
                          aria-checked={newTagColor === c}
                          aria-label={t('meta.colorAria', { color: c })}
                          onClick={() => setNewTagColor(c)}
                          className={cn(
                            'relative size-5 rounded-full border-2 transition-[transform,border-color,box-shadow] duration-[200ms] ease-[var(--ease-out)] after:absolute after:-inset-1.5 after:content-[""] hover:scale-110',
                            newTagColor === c
                              ? 'scale-110 border-[var(--ink)] shadow-[0_0_0_2px_var(--surface)]'
                              : 'border-transparent',
                          )}
                          style={{ backgroundColor: c }}
                        />
                      ))}
                    </div>
                  </div>
                </div>
            </Collapsible>
        </div>
      </Collapsible>
    </div>
  );
}
