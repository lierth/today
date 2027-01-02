import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Flame,
  FolderPlus,
  LayoutGrid,
  LayoutList,
  Play,
  Plus,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import type { Habit, HabitSubproject, SubprojectKind } from '@today/shared';
import { api, formatUserError } from '@/lib/api';
import { translate, useI18n, type TranslateFn } from '@/lib/i18n';
import { keys } from '@/lib/queries';
import { isoDate } from '@/lib/schedule';
import { formatElapsed, formatMetric, getLucideIcon, HABIT_ICONS, SUBPROJECT_COLORS } from '@/lib/icons';
import { useIsMobile } from '@/lib/useIsMobile';
import { useModalHistory } from '@/lib/useModalHistory';
import { haptic } from '@/lib/haptics';
import { useConfirm } from '@/components/Confirm';
import { Panel } from '@/components/ui/panel';
import { EmptyState } from '@/components/ui/empty-state';
import { InlineAlert } from '@/components/ui/inline-alert';
import { PageHeader } from '@/components/ui/page-header';
import { SegmentedTabs } from '@/components/SegmentedTabs';
import { HabitCheckinSheet } from '@/components/HabitCheckinSheet';
import { notifyMacHostDataChanged } from '@/components/PushSettings';
import { HabitQuickStatsPanel } from '@/components/HabitQuickStatsPanel';
import { HabitStatsView } from '@/components/HabitStatsView';
import HistoryPage from './HistoryPage';
import { WeekProgressRings } from '@/components/ui/charts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ResponsiveModal } from '@/components/ui/responsive-modal';
import { TaskListSkeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

type HabitsTab = 'projects' | 'timeline' | 'review';
const VALID_HABIT_TABS = new Set<HabitsTab>(['projects', 'timeline', 'review']);

interface SubDraft {
  id?: string;
  name: string;
  kind: SubprojectKind;
  unit: string;
  step: string;
  color: string;
}

interface HabitFormState {
  id?: string;
  group_id: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  subprojects: SubDraft[];
}

function emptyHabitForm(groupId = ''): HabitFormState {
  return {
    group_id: groupId,
    name: '',
    description: '',
    icon: 'flame',
    color: SUBPROJECT_COLORS[0]!,
    subprojects: [
      {
        name: '',
        kind: 'count',
        unit: translate('common.timesUnit'),
        step: '1',
        color: SUBPROJECT_COLORS[0]!,
      },
    ],
  };
}

function subSummaryLabel(sp: HabitSubproject, t: TranslateFn): string {
  if (sp.today_total > 0) {
    return t('habits.todayTotal', { val: formatMetric(sp.today_total), unit: sp.unit });
  }
  if (sp.month_total > 0) {
    return t('habits.monthTotal', { val: formatMetric(sp.month_total), unit: sp.unit });
  }
  if (sp.year_total > 0) {
    return t('habits.yearTotal', { val: formatMetric(sp.year_total), unit: sp.unit });
  }
  return t('habits.allTotal', { val: formatMetric(sp.all_total), unit: sp.unit });
}

function formatLogTime(iso: string, t: TranslateFn): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  const pad = (n: number) => String(n).padStart(2, '0');
  return t('habits.monthDayTime', {
    month: d.getMonth() + 1,
    day: d.getDate(),
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  });
}

function useIsLargeDesktop(): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1024px)').matches
      : false,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = () => setMatches(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  return matches;
}

export function HabitsPage({ initialTab }: { initialTab?: HabitsTab } = {}) {
  const { t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryTab = searchParams.get('tab') as HabitsTab | null;
  const queryClient = useQueryClient();
  const isMobile = useIsMobile();
  const isLargeDesktop = useIsLargeDesktop();
  const confirm = useConfirm();

  const [tab, setTabState] = useState<HabitsTab>(() => {
    if (queryTab && VALID_HABIT_TABS.has(queryTab)) return queryTab;
    if (initialTab && VALID_HABIT_TABS.has(initialTab)) return initialTab;
    return 'projects';
  });
  useEffect(() => {
    if (queryTab && VALID_HABIT_TABS.has(queryTab)) {
      setTabState(queryTab);
    } else if (initialTab && VALID_HABIT_TABS.has(initialTab)) {
      setTabState(initialTab);
    }
  }, [queryTab, initialTab]);
  const setTab = (next: HabitsTab) => {
    setTabState(next);
    if (searchParams.has('tab')) {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('tab');
      setSearchParams(nextParams, { replace: true });
    }
  };
  const [groupId, setGroupId] = useState<string>('all');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [activeHabitId, setActiveHabitId] = useState<string | null>(null);
  const [selectedHabitId, setSelectedHabitId] = useState<string | null>(null);
  const [checkinHabit, setCheckinHabit] = useState<Habit | null>(null);

  const [editorOpen, setEditorOpen] = useState(false);
  const [form, setForm] = useState<HabitFormState>(() => emptyHabitForm());
  const [saving, setSaving] = useState(false);

  const [addingGroup, setAddingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');

  const [timelineYear, setTimelineYear] = useState(() => new Date().getFullYear());
  const [timelineHabitId, setTimelineHabitId] = useState<string>('all');
  const [lightboxURL, setLightboxURL] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const habitsQuery = useQuery({
    queryKey: keys.habits,
    queryFn: () => api.habits(false),
  });

  const timelineQuery = useQuery({
    queryKey: keys.habitTimeline(timelineYear, timelineHabitId),
    queryFn: () =>
      api.habitTimeline({
        year: timelineYear,
        habit_id: timelineHabitId === 'all' ? undefined : timelineHabitId,
        limit: 200,
      }),
    enabled: tab === 'timeline',
  });

  const todayKey = habitsQuery.data?.today ?? isoDate(new Date());
  const groups = habitsQuery.data?.groups ?? [];
  const habits = habitsQuery.data?.habits ?? [];
  const activeTimers = habitsQuery.data?.active_timers ?? [];

  useEffect(() => {
    if (activeTimers.length === 0) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activeTimers.length]);

  const filteredHabits = useMemo(() => {
    if (groupId === 'all') return habits;
    return habits.filter((h) => h.group_id === groupId);
  }, [habits, groupId]);

  const selectedHabit = useMemo(
    () => (selectedHabitId ? habits.find((h) => h.id === selectedHabitId) ?? null : null),
    [habits, selectedHabitId],
  );

  const desktopActiveHabit = useMemo(
    () =>
      (activeHabitId ? filteredHabits.find((h) => h.id === activeHabitId) : null) ??
      filteredHabits[0] ??
      null,
    [filteredHabits, activeHabitId],
  );

  const weekRingDays = useMemo(() => {
    const weekdayKeys = [
      'calendar.weekday.6',
      'calendar.weekday.0',
      'calendar.weekday.1',
      'calendar.weekday.2',
      'calendar.weekday.3',
      'calendar.weekday.4',
      'calendar.weekday.5',
    ] as const;
    const base = new Date(`${todayKey}T12:00:00`);
    const validBase = Number.isNaN(base.getTime()) ? new Date() : base;
    const total = habits.length;
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(validBase);
      d.setDate(validBase.getDate() - (6 - i));
      const key = isoDate(d);
      const done = habits.reduce((sum, h) => {
        const hit = h.recent_dots?.some((dot) => dot.date === key && dot.colors.length > 0);
        return sum + (hit ? 1 : 0);
      }, 0);
      return {
        date: key,
        weekday: t(weekdayKeys[d.getDay()]!),
        done,
        total,
      };
    });
  }, [habits, todayKey, t]);

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.habits }),
      queryClient.invalidateQueries({ queryKey: ['habit-stats'] }),
      queryClient.invalidateQueries({ queryKey: ['habit-timeline'] }),
      queryClient.invalidateQueries({ queryKey: ['stats'] }),
    ]);
  };

  const openCreateHabit = () => {
    setForm(emptyHabitForm(groupId === 'all' ? '' : groupId));
    setEditorOpen(true);
  };

  const openEditHabit = (h: Habit) => {
    setForm({
      id: h.id,
      group_id: h.group_id || '',
      name: h.name,
      description: h.description || '',
      icon: h.icon || 'flame',
      color: h.color || SUBPROJECT_COLORS[0]!,
      subprojects: h.subprojects.map((sp) => ({
        id: sp.id,
        name: sp.name,
        kind: sp.kind,
        unit: sp.unit,
        step: String(sp.step || 1),
        color: sp.color || SUBPROJECT_COLORS[0]!,
      })),
    });
    setEditorOpen(true);
  };

  const closeEditor = () => {
    if (saving) return;
    setEditorOpen(false);
  };
  const { dismiss: dismissEditor } = useModalHistory(editorOpen, closeEditor, 'habit-editor');

  const saveHabit = async () => {
    const name = form.name.trim();
    if (!name) {
      toast.error(t('habits.nameRequired'));
      return;
    }
    const cleanSubs = form.subprojects
      .map((sp, i) => ({
        id: sp.id,
        name: sp.name.trim() || (i === 0 ? name : ''),
        kind: sp.kind,
        unit:
          sp.unit.trim() || (sp.kind === 'timed' ? t('common.minuteUnit') : t('common.timesUnit')),
        step: Number(sp.step) > 0 ? Number(sp.step) : sp.kind === 'timed' ? 15 : 1,
        color: sp.color || SUBPROJECT_COLORS[i % SUBPROJECT_COLORS.length]!,
      }))
      .filter((sp) => sp.name !== '');

    if (cleanSubs.length === 0) {
      toast.error(t('habits.subprojectRequired'));
      return;
    }

    setSaving(true);
    try {
      if (form.id) {
        await api.updateHabit(form.id, {
          group_id: form.group_id,
          name,
          description: form.description.trim(),
          icon: form.icon,
          color: form.color,
          subprojects: cleanSubs,
        });
        toast.success(t('habits.updatedToast'));
      } else {
        await api.createHabit({
          group_id: form.group_id,
          name,
          description: form.description.trim(),
          icon: form.icon,
          color: form.color,
          subprojects: cleanSubs,
        });
        toast.success(t('habits.createdToast'));
      }
      await invalidate();
      setEditorOpen(false);
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setSaving(false);
    }
  };

  const deleteHabit = async (h: { id: string; name: string }) => {
    const ok = await confirm(t('habits.deleteTitle', { name: h.name }), t('habits.deleteDesc'), true);
    if (!ok) return;
    try {
      await api.deleteHabit(h.id);
      setEditorOpen(false);
      if (selectedHabitId === h.id) setSelectedHabitId(null);
      await invalidate();
      toast.success(t('common.deleted'));
    } catch (err) {
      toast.error(formatUserError(err));
    }
  };

  const createGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = newGroupName.trim();
    if (!n) return;
    try {
      const res = await api.createHabitGroup(n);
      setNewGroupName('');
      setAddingGroup(false);
      setGroupId(res.group.id);
      await invalidate();
    } catch (err) {
      toast.error(formatUserError(err));
    }
  };

  const toggleTimerFromCard = async (habitId: string, subprojectId: string, running: boolean) => {
    try {
      if (running) {
        const res = await api.stopHabitTimer(habitId, {
          subproject_id: subprojectId,
          date_local: todayKey,
          commit: true,
        });
        await invalidate();
        notifyMacHostDataChanged();
        toast.success(t('habits.timerCompletedAuto', { elapsed: formatElapsed(res.duration_sec) }));
      } else {
        await api.startHabitTimer(habitId, subprojectId);
        await invalidate();
        notifyMacHostDataChanged();
        toast.success(t('habits.timerStartedToast'));
      }
    } catch (err) {
      toast.error(formatUserError(err));
    }
  };

  const discardTimer = async (habitId: string, subprojectId: string) => {
    try {
      await api.stopHabitTimer(habitId, { subproject_id: subprojectId, commit: false });
      await invalidate();
      toast.success(t('habits.timerCancelled'));
    } catch (err) {
      toast.error(formatUserError(err));
    }
  };

  const deleteLog = async (logId: string) => {
    const ok = await confirm(t('habits.deleteLogTitle'), t('habits.deleteLogDesc'), true);
    if (!ok) return;
    try {
      await api.deleteHabitLog(logId);
      await invalidate();
      toast.success(t('common.deleted'));
    } catch (err) {
      toast.error(formatUserError(err));
    }
  };

  // Detail drill-down view when a habit card is tapped.
  if (selectedHabit) {
    return (
      <>
        <HabitStatsView
          habit={selectedHabit}
          todayKey={todayKey}
          onBack={() => setSelectedHabitId(null)}
          onCheckin={() => setCheckinHabit(selectedHabit)}
          onEdit={() => openEditHabit(selectedHabit)}
        />
        <HabitCheckinSheet
          habit={checkinHabit}
          activeTimers={activeTimers}
          todayKey={todayKey}
          open={Boolean(checkinHabit)}
          onOpenChange={(v) => {
            if (!v) setCheckinHabit(null);
          }}
        />
        {renderEditor()}
      </>
    );
  }

  function renderEditor() {
    const body = (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex-1 space-y-3 overflow-y-auto px-4 pt-2 pb-4">
          <Input
            aria-label={t('habits.nameAria')}
            placeholder={t('habits.namePlaceholder')}
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            maxLength={60}
          />
          <Input
            aria-label={t('habits.descAria')}
            placeholder={t('habits.descPlaceholder')}
            value={form.description}
            onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
            maxLength={100}
          />

          {groups.length > 0 && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-[var(--muted)]">{t('habits.groupLabel')}</span>
              <Select
                value={form.group_id || '__none__'}
                onValueChange={(v) => setForm((f) => ({ ...f, group_id: v === '__none__' ? '' : v }))}
              >
                <SelectTrigger className="h-9 min-w-[120px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">{t('habits.noGroup')}</SelectItem>
                  {groups.map((g) => (
                    <SelectItem key={g.id} value={g.id}>
                      {g.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {/* Subprojects list */}
          <div className="space-y-2 rounded-[11px] border border-[var(--line)] bg-[var(--card-2)] p-3">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-semibold text-[var(--fg)]">{t('habits.subprojectsLabel')}</span>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() =>
                  setForm((f) => ({
                    ...f,
                    subprojects: [
                      ...f.subprojects,
                      {
                        name: '',
                        kind: 'count',
                        unit: t('common.timesUnit'),
                        step: '1',
                        color: SUBPROJECT_COLORS[f.subprojects.length % SUBPROJECT_COLORS.length]!,
                      },
                    ],
                  }))
                }
              >
                <Plus className="size-3" />
                {t('habits.addSubproject')}
              </Button>
            </div>

            <div className="space-y-2">
              {form.subprojects.map((sp, idx) => (
                <div
                  key={sp.id ?? idx}
                  className="space-y-2 rounded-[9px] border border-[var(--line)] bg-[var(--surface)] p-2.5"
                >
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-label={t('habits.switchColorAria')}
                      onClick={() =>
                        setForm((f) => {
                          const next = [...f.subprojects];
                          const curIdx = SUBPROJECT_COLORS.indexOf(sp.color);
                          const nextCol =
                            SUBPROJECT_COLORS[(curIdx + 1) % SUBPROJECT_COLORS.length]!;
                          next[idx] = { ...sp, color: nextCol };
                          return { ...f, subprojects: next };
                        })
                      }
                      className="size-5 shrink-0 rounded-full border border-black/15"
                      style={{ backgroundColor: sp.color }}
                    />
                    <Input
                      aria-label={t('habits.subprojectNameAria', { index: idx + 1 })}
                      placeholder={
                        idx === 0
                          ? t('habits.subprojectFirstPlaceholder')
                          : t('habits.subprojectPlaceholder')
                      }
                      value={sp.name}
                      onChange={(e) =>
                        setForm((f) => {
                          const next = [...f.subprojects];
                          next[idx] = { ...sp, name: e.target.value };
                          return { ...f, subprojects: next };
                        })
                      }
                      className="h-9 flex-1"
                    />
                    {form.subprojects.length > 1 && (
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        aria-label={t('habits.removeSubprojectAria')}
                        onClick={() =>
                          setForm((f) => ({
                            ...f,
                            subprojects: f.subprojects.filter((_, i) => i !== idx),
                          }))
                        }
                      >
                        <X className="size-3.5" />
                      </Button>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-1.5">
                    <Select
                      value={sp.kind}
                      onValueChange={(v) =>
                        setForm((f) => {
                          const next = [...f.subprojects];
                          const k = v as SubprojectKind;
                          next[idx] = {
                            ...sp,
                            kind: k,
                            unit:
                              k === 'timed'
                                ? t('common.minuteUnit')
                                : sp.unit === t('common.minuteUnit') || sp.unit === '分钟'
                                  ? t('common.timesUnit')
                                  : sp.unit,
                            step: k === 'timed' ? '15' : sp.step,
                          };
                          return { ...f, subprojects: next };
                        })
                      }
                    >
                      <SelectTrigger className="h-8.5 w-full text-[12.5px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="count">{t('habits.kindCount')}</SelectItem>
                        <SelectItem value="timed">{t('habits.kindTimed')}</SelectItem>
                      </SelectContent>
                    </Select>

                    <Input
                      aria-label={t('habits.unitAria')}
                      placeholder={t('habits.unitAria')}
                      value={sp.unit}
                      onChange={(e) =>
                        setForm((f) => {
                          const next = [...f.subprojects];
                          next[idx] = { ...sp, unit: e.target.value };
                          return { ...f, subprojects: next };
                        })
                      }
                      className="h-8.5 text-[12.5px]"
                    />

                    <Input
                      type="number"
                      step="any"
                      min="0.1"
                      aria-label={t('habits.stepAria')}
                      placeholder={t('habits.stepPlaceholder')}
                      value={sp.step}
                      onChange={(e) =>
                        setForm((f) => {
                          const next = [...f.subprojects];
                          next[idx] = { ...sp, step: e.target.value };
                          return { ...f, subprojects: next };
                        })
                      }
                      className="h-8.5 font-mono text-[12.5px]"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="text-[11.5px] font-medium text-[var(--muted)]">{t('common.icon')}</span>
            <div className="grid grid-cols-8 gap-1.5">
              {HABIT_ICONS.map(({ id, label, icon: Icon }) => {
                const active = form.icon === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-label={label}
                    onClick={() => setForm((f) => ({ ...f, icon: id }))}
                    className={cn(
                      'grid aspect-square place-items-center rounded-[9px] border transition-colors',
                      active
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--line)] bg-[var(--surface)] text-[var(--fg-2)] hover:border-[var(--line-strong)]',
                    )}
                  >
                    <Icon className="size-4" />
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11.5px] font-medium text-[var(--muted)]">{t('habits.primaryColor')}</span>
            <div className="flex flex-wrap gap-1.5">
              {SUBPROJECT_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={c}
                  onClick={() => setForm((f) => ({ ...f, color: c }))}
                  className={cn(
                    'size-6 rounded-full border-2 transition-transform',
                    form.color === c ? 'scale-110 border-[var(--fg)]' : 'border-transparent',
                  )}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </div>
        </div>

        <div
          className={cn(
            'flex shrink-0 items-center gap-2 border-t border-[var(--line-2)] bg-[var(--surface)] px-4 pt-3',
            isMobile ? 'pb-[calc(var(--safe-bottom)+10px)] md:pb-4' : 'pb-3',
          )}
        >
          {form.id && (
            <Button
              type="button"
              variant="destructiveOutline"
              size="icon"
              aria-label={t('common.delete')}
              onClick={() => void deleteHabit({ id: form.id!, name: form.name || t('habits.fallbackHabit') })}
            >
              <Trash2 className="size-4" />
            </Button>
          )}
          <Button
            type="button"
            variant="secondary"
            className="flex-1"
            disabled={saving}
            onClick={closeEditor}
          >
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            className="flex-[1.5]"
            disabled={saving || !form.name.trim()}
            onClick={() => void saveHabit()}
          >
            {saving ? t('common.saving') : t('common.save')}
          </Button>
        </div>
      </div>
    );

    return (
      <ResponsiveModal
        open={editorOpen}
        onOpenChange={setEditorOpen}
        onMobileOpenChange={(next) => {
          if (next) setEditorOpen(true);
          else dismissEditor();
        }}
        title={form.id ? t('habits.editTitle') : t('habits.createTitle')}
        description={t('habits.modalDesc')}
        onOpenAutoFocus={(e) => {
          if (!window.matchMedia?.('(pointer: fine)').matches) e.preventDefault();
        }}
        mobileContentClassName="max-h-[min(88dvh,calc(var(--today-vvh,100dvh)-var(--mobile-safe-top)-12px))]"
        desktopContentClassName="max-h-[min(86dvh,calc(var(--today-vvh,100dvh)-var(--desktop-top-offset)-env(safe-area-inset-bottom)-2rem))] sm:max-w-[500px]"
      >
        {body}
      </ResponsiveModal>
    );
  }

  return (
    <div className="flex flex-col gap-3.5">
      <PageHeader
        title={t('nav.habits')}
        icon={<Flame className="size-5" />}
        actions={
          <>
            <SegmentedTabs<HabitsTab>
              ariaLabel={t('habits.viewAria')}
              value={tab}
              onChange={setTab}
              fullWidth
              className="flex-1 md:flex-initial"
              options={[
                { value: 'projects', label: t('habits.viewProjects') },
                { value: 'timeline', label: t('habits.viewStats') },
                { value: 'review', label: t('habits.viewReview') },
              ]}
            />
            <Button type="button" size="sm" onClick={openCreateHabit} className="shrink-0">
              <Plus className="size-4" />
              {t('days.new')}
            </Button>
          </>
        }
      />

      {/* Active running timers banner */}
      {activeTimers.length > 0 && (
        <div className="space-y-2">
          {activeTimers.map((tm) => {
            const elapsed = Math.max(
              0,
              Math.floor((nowMs - new Date(tm.started_at).getTime()) / 1000),
            );
            return (
              <Panel
                key={tm.subproject_id}
                className="flex items-center justify-between gap-2 border-[var(--accent-line)] bg-[var(--accent-soft)] px-3.5 py-2.5"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Clock className="size-4 shrink-0 text-[var(--accent)]" />
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-semibold text-[var(--fg)]">
                      {tm.habit_name} · {tm.subproject_name}
                    </div>
                    <div className="font-mono text-[12px] font-bold tabular-nums text-[var(--accent)]">
                      {formatElapsed(elapsed)}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => void discardTimer(tm.habit_id, tm.subproject_id)}
                  >
                    {t('common.cancel')}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    onClick={() => void toggleTimerFromCard(tm.habit_id, tm.subproject_id, true)}
                  >
                    <Square className="size-3 fill-current" />
                    {t('habits.stopAndCheckin')}
                  </Button>
                </div>
              </Panel>
            );
          })}
        </div>
      )}

      <div key={tab} className="panel-stage flex min-w-0 flex-col gap-3.5">
      {tab === 'projects' ? (
        <>
          {/* Compact 7-day habit progress ring strip */}
          {habits.length > 0 && (
            <Panel className="px-2.5 py-2">
              <WeekProgressRings
                days={weekRingDays}
                selectedDate={selectedDay ?? todayKey}
                onSelect={(date) => setSelectedDay((cur) => (cur === date ? null : date))}
              />
            </Panel>
          )}

          {/* Group filter pills & view mode toggle */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-1">
            <button
              type="button"
              onClick={() => setGroupId('all')}
              className={cn(
                'relative h-9 shrink-0 rounded-full border px-3 text-[12.5px] font-medium transition-colors after:absolute after:-inset-y-1.5 after:inset-x-0 md:h-8 md:after:hidden',
                groupId === 'all'
                  ? 'border-[var(--accent-line)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                  : 'border-[var(--line)] bg-[var(--surface)] text-[var(--fg-2)]',
              )}
            >
              {t('common.all')}
            </button>
            {groups.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => setGroupId(g.id)}
                className={cn(
                  'relative h-9 shrink-0 rounded-full border px-3 text-[12.5px] font-medium transition-colors after:absolute after:-inset-y-1.5 after:inset-x-0 md:h-8 md:after:hidden',
                  groupId === g.id
                    ? 'border-[var(--accent-line)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                    : 'border-[var(--line)] bg-[var(--surface)] text-[var(--fg-2)]',
                )}
              >
                {g.name}
              </button>
            ))}
            {addingGroup ? (
              <form onSubmit={createGroup} className="flex shrink-0 items-center gap-1">
                <Input
                  autoFocus
                  aria-label={t('habits.newGroupAria')}
                  placeholder={t('habits.newGroupPlaceholder')}
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  className="h-8 w-24 text-[12.5px]"
                />
                <Button type="submit" size="xs">
                  {t('common.done')}
                </Button>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={t('common.cancel')}
                  onClick={() => {
                    setAddingGroup(false);
                    setNewGroupName('');
                  }}
                >
                  <X className="size-3.5" />
                </Button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setAddingGroup(true)}
                aria-label={t('habits.newGroupAria')}
                className="relative inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-dashed border-[var(--line-strong)] px-2.5 text-[12px] text-[var(--muted)] after:absolute after:-inset-y-1.5 after:inset-x-0 hover:text-[var(--fg)] md:h-8 md:after:hidden"
              >
                <FolderPlus className="size-3.5" />
                {t('habits.newGroupBtn')}
              </button>
            )}
            </div>

            <div className="flex shrink-0 items-center gap-1 rounded-[8px] border border-[var(--line)] bg-[var(--surface)] p-0.5">
              <button
                type="button"
                aria-label={t('habits.gridViewAria')}
                aria-pressed={viewMode === 'grid'}
                onClick={() => setViewMode('grid')}
                className={cn(
                  'grid size-7 place-items-center rounded-[6px] transition-colors',
                  viewMode === 'grid'
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--muted)] hover:text-[var(--fg)]',
                )}
              >
                <LayoutGrid className="size-3.5" />
              </button>
              <button
                type="button"
                aria-label={t('habits.listViewAria')}
                aria-pressed={viewMode === 'list'}
                onClick={() => setViewMode('list')}
                className={cn(
                  'grid size-7 place-items-center rounded-[6px] transition-colors',
                  viewMode === 'list'
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--muted)] hover:text-[var(--fg)]',
                )}
              >
                <LayoutList className="size-3.5" />
              </button>
            </div>
          </div>

          {habitsQuery.isPending && !habitsQuery.data ? (
            <TaskListSkeleton rows={4} />
          ) : habitsQuery.error && !habitsQuery.data ? (
            <InlineAlert>{formatUserError(habitsQuery.error)}</InlineAlert>
          ) : filteredHabits.length === 0 ? (
            <EmptyState
              tone="q1"
              icon={<Flame className="size-5" />}
              title={t('habits.emptyTitle')}
              description={t('habits.emptyDesc')}
              action={
                <Button type="button" size="sm" onClick={openCreateHabit}>
                  <Plus className="size-3.5" />
                  {t('habits.createFirst')}
                </Button>
              }
            />
          ) : (
            <div
              className={cn(
                'grid items-start gap-4',
                isLargeDesktop && desktopActiveHabit
                  ? 'lg:grid-cols-[minmax(0,1fr)_340px]'
                  : 'grid-cols-1',
              )}
            >
              <div
                className={cn(
                  viewMode === 'list'
                    ? 'flex flex-col gap-2'
                    : 'grid gap-3 md:grid-cols-2',
                )}
              >
                {filteredHabits.map((h) => {
                  const Icon = getLucideIcon(h.icon);
                  const isActiveDesktop = isLargeDesktop && desktopActiveHabit?.id === h.id;
                  if (viewMode === 'list') {
                    const last7 = weekRingDays.map((day) => {
                      const dot = h.recent_dots?.find((d) => d.date === day.date);
                      return {
                        date: day.date,
                        checked: Boolean(dot && dot.colors.length > 0),
                        selected: (selectedDay ?? todayKey) === day.date,
                      };
                    });
                    return (
                      <Panel
                        key={h.id}
                        className={cn(
                          'flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors hover:border-[var(--line-strong)]',
                          isActiveDesktop && 'border-[var(--accent-line)] bg-[var(--accent-soft)]/25',
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (isLargeDesktop) setActiveHabitId(h.id);
                            else setSelectedHabitId(h.id);
                          }}
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                        >
                          <span
                            className="entity-icon-well grid size-8 shrink-0 place-items-center"
                            style={{
                              backgroundColor: `color-mix(in srgb, ${h.color || 'var(--accent)'} 12%, transparent)`,
                              color: h.color || 'var(--accent)',
                            }}
                          >
                            <Icon className="size-4" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[14px] font-semibold text-[var(--fg)]">
                              {h.name}
                            </span>
                            {h.description && (
                              <span className="block truncate text-[11px] text-[var(--muted)]">
                                {h.description}
                              </span>
                            )}
                          </span>
                        </button>
                        <div className="flex shrink-0 items-center gap-2.5">
                          <div className="flex items-center gap-1" aria-label={t('habits.recent7Aria')}>
                            {last7.map((d) => (
                              <span
                                key={d.date}
                                className={cn(
                                  'size-2.5 rounded-full transition-colors',
                                  !d.checked && 'bg-[var(--pill)]',
                                  d.selected && 'ring-1 ring-[var(--accent)] ring-offset-1 ring-offset-[var(--surface)]',
                                )}
                                style={
                                  d.checked ? { backgroundColor: h.color || 'var(--accent)' } : undefined
                                }
                              />
                            ))}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              haptic('light');
                              setCheckinHabit(h);
                            }}
                            className={cn(
                              'h-7 rounded-[7px] px-2 text-[11.5px] font-semibold transition-colors',
                              h.done_today
                                ? 'bg-[var(--success-soft)] text-[var(--success)]'
                                : 'bg-[var(--accent-soft)] text-[var(--accent)]',
                            )}
                          >
                            {h.done_today ? t('habits.checkedShort') : t('habits.checkinLabel')}
                          </button>
                        </div>
                      </Panel>
                    );
                  }
                  return (
                    <Panel
                      key={h.id}
                      className={cn(
                        'flex flex-col gap-3 p-3.5 transition-[border-color] hover:border-[var(--line-strong)]',
                        isActiveDesktop && 'border-[var(--accent-line)]',
                      )}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            if (isLargeDesktop) setActiveHabitId(h.id);
                            else setSelectedHabitId(h.id);
                          }}
                          className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                        >
                        <div
                          className="entity-icon-well grid size-10 shrink-0 place-items-center"
                          style={{
                            backgroundColor: `color-mix(in srgb, ${h.color || 'var(--accent)'} 12%, transparent)`,
                            color: h.color || 'var(--accent)',
                          }}
                        >
                          <Icon className="size-5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[15px] font-semibold text-[var(--fg)]">
                            {h.name}
                          </div>
                          {h.description && (
                            <div className="truncate text-[11.5px] text-[var(--muted)]">
                              {h.description}
                            </div>
                          )}
                          {/* 21-day multi-color activity dot strip */}
                          <div className="mt-2 flex items-center gap-[3px]" aria-hidden>
                            {h.recent_dots.map((d) => (
                              <span
                                key={d.date}
                                className="h-[10px] w-[4px] overflow-hidden rounded-[1.5px] bg-[var(--pill)]"
                              >
                                {d.colors.length > 0 && (
                                  <span
                                    className="block h-full w-full"
                                    style={{ backgroundColor: d.colors[0] }}
                                  />
                                )}
                              </span>
                            ))}
                          </div>
                        </div>
                      </button>

                      {/* Quick check-in ring badge */}
                      <button
                        type="button"
                        aria-label={t('habits.quickCheckinAria', { name: h.name })}
                        onClick={() => {
                          haptic('light');
                          setCheckinHabit(h);
                        }}
                        className={cn(
                          'flex size-13 shrink-0 flex-col items-center justify-center rounded-full border transition-transform active:scale-95',
                          !h.done_today &&
                            'border-[var(--line-strong)] bg-[var(--card-2)] text-[var(--fg)] hover:border-[var(--accent)]',
                        )}
                        style={
                          h.done_today
                            ? {
                                backgroundColor: `color-mix(in srgb, ${h.color || 'var(--accent)'} 16%, var(--surface))`,
                                borderColor: `color-mix(in srgb, ${h.color || 'var(--accent)'} 42%, var(--line))`,
                                color: h.color || 'var(--accent)',
                              }
                            : undefined
                        }
                      >
                        <span className="font-mono text-[14px] leading-none font-bold tabular-nums">
                          {h.total_days}
                          <span className="text-[10px] font-normal">{t('common.dayUnit')}</span>
                        </span>
                        <span className="mt-0.5 text-[9.5px] opacity-80">
                          {h.done_today ? t('habits.checkedLong') : t('habits.checkinLabel')}
                        </span>
                      </button>
                    </div>

                    {/* Subproject metric pills */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {h.subprojects.map((sp) => {
                        const running = activeTimers.some((tm) => tm.subproject_id === sp.id);
                        return (
                          <div
                            key={sp.id}
                            className="inline-flex items-center gap-1.5 rounded-[8px] bg-[var(--surface-2)] px-2.5 py-1 text-[11.5px]"
                          >
                            <span
                              className="size-2 shrink-0 rounded-full"
                              style={{ backgroundColor: sp.color || 'var(--accent)' }}
                            />
                            <span className="font-medium text-[var(--fg)]">{sp.name}</span>
                            <span className="font-mono text-[11px] tabular-nums text-[var(--muted)]">
                              {subSummaryLabel(sp, t)}
                            </span>
                            {sp.kind === 'timed' && (
                              <button
                                type="button"
                                aria-label={
                                  running
                                    ? t('habits.stopTimerAria', { name: sp.name })
                                    : t('habits.startTimerAria', { name: sp.name })
                                }
                                onClick={() => void toggleTimerFromCard(h.id, sp.id, running)}
                                className={cn(
                                  'relative ml-0.5 grid size-5 place-items-center rounded-full transition-colors after:absolute after:-inset-2.5 md:after:-inset-1',
                                  running
                                    ? 'bg-[var(--error-soft)] text-[var(--error)]'
                                    : 'bg-[var(--surface)] text-[var(--accent)] hover:bg-[var(--accent-soft)]',
                                )}
                              >
                                {running ? (
                                  <Square className="size-2.5 fill-current" />
                                ) : (
                                  <Play className="size-2.5 fill-current" />
                                )}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </Panel>
                );
              })}
              </div>

              {isLargeDesktop && desktopActiveHabit && (
                <HabitQuickStatsPanel
                  habit={desktopActiveHabit}
                  todayKey={todayKey}
                  onOpenDetail={() => setSelectedHabitId(desktopActiveHabit.id)}
                  onCheckin={() => setCheckinHabit(desktopActiveHabit)}
                />
              )}
            </div>
          )}
        </>
      ) : tab === 'review' ? (
        <HistoryPage embedded />
      ) : (
        /* Timeline View */
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="icon-xs"
                aria-label={t('common.prevYear')}
                onClick={() => setTimelineYear((y) => y - 1)}
              >
                <ChevronLeft className="size-3.5" />
              </Button>
              <span className="font-mono text-[13.5px] font-semibold tabular-nums text-[var(--fg)]">
                {t('common.yearSuffix', { year: timelineYear })}
              </span>
              <Button
                type="button"
                variant="outline"
                size="icon-xs"
                aria-label={t('common.nextYear')}
                onClick={() => setTimelineYear((y) => y + 1)}
              >
                <ChevronRight className="size-3.5" />
              </Button>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto py-1">
              <button
                type="button"
                onClick={() => setTimelineHabitId('all')}
                className={cn(
                  'relative h-9 shrink-0 rounded-full border px-3 text-[12px] font-medium after:absolute after:-inset-y-1.5 after:inset-x-0 md:h-7.5 md:px-2.5 md:after:hidden',
                  timelineHabitId === 'all'
                    ? 'border-[var(--accent-line)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                    : 'border-[var(--line)] bg-[var(--surface)] text-[var(--fg-2)]',
                )}
              >
                {t('common.all')}
              </button>
              {habits.map((h) => (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => setTimelineHabitId(h.id)}
                  className={cn(
                    'relative h-9 shrink-0 rounded-full border px-3 text-[12px] font-medium after:absolute after:-inset-y-1.5 after:inset-x-0 md:h-7.5 md:px-2.5 md:after:hidden',
                    timelineHabitId === h.id
                      ? 'border-[var(--accent-line)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                      : 'border-[var(--line)] bg-[var(--surface)] text-[var(--fg-2)]',
                  )}
                >
                  {h.name}
                </button>
              ))}
            </div>
          </div>

          {timelineQuery.isPending && !timelineQuery.data ? (
            <TaskListSkeleton rows={4} />
          ) : (timelineQuery.data?.logs ?? []).length === 0 ? (
            <Panel className="px-4 py-12 text-center text-[13px] text-[var(--muted)]">
              {t('habits.timelineEmpty', { year: timelineYear })}
            </Panel>
          ) : (
            <div className="space-y-2.5">
              {(timelineQuery.data?.logs ?? []).map((log) => {
                const Icon = getLucideIcon(log.habit_icon);
                return (
                  <Panel key={log.id} className="space-y-2 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className="entity-icon-well grid size-7 shrink-0 place-items-center"
                          style={{
                            backgroundColor: `color-mix(in srgb, ${log.habit_color || 'var(--accent)'} 12%, transparent)`,
                            color: log.habit_color || 'var(--accent)',
                          }}
                        >
                          <Icon className="size-3.5" />
                        </span>
                        <span className="truncate text-[14px] font-semibold text-[var(--fg)]">
                          {log.habit_name}
                        </span>
                      </div>
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        aria-label={t('habits.deleteLogAria')}
                        onClick={() => void deleteLog(log.id)}
                      >
                        <Trash2 className="size-3.5 text-[var(--muted)]" />
                      </Button>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className="inline-flex items-center gap-1 rounded-[6px] px-2 py-0.5 text-[12px] font-medium text-white"
                        style={{ backgroundColor: log.subproject_color || 'var(--accent)' }}
                      >
                        {log.subproject_name}
                      </span>
                      <span className="rounded-[6px] bg-[var(--pill)] px-2 py-0.5 font-mono text-[12px] font-semibold tabular-nums text-[var(--fg)]">
                        {formatMetric(log.value)} {log.subproject_unit}
                      </span>
                      {log.duration_sec > 0 && (
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums text-[var(--muted)]">
                          <Clock className="size-3" />
                          {formatElapsed(log.duration_sec)}
                        </span>
                      )}
                    </div>

                    {log.note && (
                      <p className="text-[13px] leading-relaxed text-[var(--fg-2)]">{log.note}</p>
                    )}

                    {log.photo_url && (
                      <button
                        type="button"
                        onClick={() => setLightboxURL(log.photo_url!)}
                        className="block overflow-hidden rounded-[10px] border border-[var(--line)]"
                      >
                        <img
                          src={log.photo_url}
                          alt={t('habits.photoAlt')}
                          loading="lazy"
                          className="max-h-48 w-auto object-cover"
                        />
                      </button>
                    )}

                    <div className="font-mono text-[11px] tabular-nums text-[var(--muted)]">
                      {log.date_local} · {formatLogTime(log.logged_at, t)}
                    </div>
                  </Panel>
                );
              })}
            </div>
          )}
        </div>
      )}
      </div>

      <HabitCheckinSheet
        habit={checkinHabit}
        activeTimers={activeTimers}
        todayKey={todayKey}
        open={Boolean(checkinHabit)}
        onOpenChange={(v) => {
          if (!v) setCheckinHabit(null);
        }}
      />

      {renderEditor()}

      {/* Fullscreen photo preview lightbox */}
      <Dialog open={Boolean(lightboxURL)} onOpenChange={(v) => !v && setLightboxURL(null)}>
        <DialogContent
          mobileMode="center"
          className="max-w-[92vw] border-0 bg-transparent p-0 shadow-none sm:max-w-[720px]"
        >
          <DialogHeader className="sr-only">
            <DialogTitle>{t('habits.photoPreviewTitle')}</DialogTitle>
            <DialogDescription>{t('habits.photoPreviewDesc')}</DialogDescription>
          </DialogHeader>
          {lightboxURL && (
            <img
              src={lightboxURL}
              alt={t('habits.photoAlt')}
              className="max-h-[84dvh] w-full rounded-[14px] object-contain"
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
export default HabitsPage;
