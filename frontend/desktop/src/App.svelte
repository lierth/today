<script lang="ts">
  /**
   * The tray panel: a compact 376px desk dashboard supporting Slate (light)
   * and Graphite (dark) across Today / Inbox / Matrix.
   */
  import {
    Panel,
    type ActiveTimer,
    type DayHighlight,
    type HabitChip,
    type Item,
    type MatrixView,
    type TodayView,
  } from './mygo';
  import BrandMark from './BrandMark.svelte';
  import { onMount } from 'svelte';
  import Card from './lib/ui/Card.svelte';
  import Check from './lib/ui/Check.svelte';
  import Dot from './lib/ui/Dot.svelte';
  import QuickAdd from './lib/ui/QuickAdd.svelte';
  import Toast from './lib/ui/Toast.svelte';
  import {
    colorBlind,
    isDark,
    loadPrefs,
    startTheme,
    toggleTheme,
    watchAccessibility,
  } from './lib/theme';
  import { LANG_STORAGE_KEY } from '@today/shared';
  import { carriedDay, carryToday, cleanWeather, live, toggleDone } from './lib/panel';
  import { syncLanguageFromSettings, t } from './lib/i18n';

  type PanelTab = 'today' | 'inbox' | 'matrix';

  const QUAD_META = $derived([
    {
      key: 'q1' as const,
      num: 1,
      code: 'Q1',
      label: $t('app.q1'),
      color: 'var(--q1)',
      soft: 'var(--q1-soft)',
    },
    {
      key: 'q2' as const,
      num: 2,
      code: 'Q2',
      label: $t('app.q2'),
      color: 'var(--q2)',
      soft: 'var(--q2-soft)',
    },
    {
      key: 'q3' as const,
      num: 3,
      code: 'Q3',
      label: $t('app.q3'),
      color: 'var(--q3)',
      soft: 'var(--q3-soft)',
    },
    {
      key: 'q4' as const,
      num: 4,
      code: 'Q4',
      label: $t('app.q4'),
      color: 'var(--q4)',
      soft: 'var(--q4-soft)',
    },
  ]);

  let tab = $state<PanelTab>('today');
  let activeQuad = $state<'q1' | 'q2' | 'q3' | 'q4'>('q1');
  let view = $state<TodayView | null>(null);
  let inboxItems = $state<Item[]>([]);
  let matrixView = $state<MatrixView>({ q1: [], q2: [], q3: [], q4: [] });
  let error = $state('');
  let loadError = $state('');
  let busy = $state(false);
  let loading = $state(true);
  let tabLoading = $state(false);
  let inboxLoaded = $state(false);
  let matrixLoaded = $state(false);
  let refreshing = $state(false);
  let showDoneToday = $state(false);
  let keyboardNavigation = $state(false);
  let pending = $state<string[]>([]);
  let stoppingTimers = $state<string[]>([]);
  let checkingHabits = $state<string[]>([]);
  let nowMs = $state(Date.now());

  const blind = colorBlind;
  const weatherText = $derived(cleanWeather(view?.weather));
  const totalCount = $derived(view?.total ?? 0);
  const doneCount = $derived(view?.done ?? 0);
  const doneRatio = $derived(totalCount > 0 ? doneCount / totalCount : 0);
  const dayPercent = $derived(totalCount > 0 ? Math.round(doneRatio * 100) : 0);
  const allTodayDone = $derived(totalCount > 0 && doneCount >= totalCount);
  const ringCircumference = 2 * Math.PI * 14;
  const ringDashOffset = $derived(ringCircumference * (1 - Math.min(1, Math.max(0, doneRatio))));
  const openTodayItems = $derived((view?.items ?? []).filter((it) => !it.done));
  const doneTodayItems = $derived((view?.items ?? []).filter((it) => it.done));
  const activeTimers = $derived(view?.active_timers ?? []);
  const todayHabits = $derived(view?.habits ?? []);
  const allHabitsDone = $derived(todayHabits.length > 0 && todayHabits.every((h) => h.done_today));
  const highlightDays = $derived(view?.days ?? []);
  const visibleDays = $derived(highlightDays.slice(0, 2));
  const totalMatrixCount = $derived(
    QUAD_META.reduce((sum, q) => sum + (matrixView[q.key]?.length ?? 0), 0),
  );
  const activeQuadMeta = $derived(QUAD_META.find((q) => q.key === activeQuad) ?? QUAD_META[0]);
  const activeQuadList = $derived(matrixView[activeQuad] ?? []);
  const tabIndex = $derived(tab === 'today' ? 0 : tab === 'inbox' ? 1 : 2);

  $effect(() => {
    if (activeTimers.length === 0) return;
    nowMs = Date.now();
    const timer = window.setInterval(() => {
      nowMs = Date.now();
    }, 1000);
    return () => window.clearInterval(timer);
  });

  function formatTimerElapsed(startedAt: string, now: number): string {
    const start = Date.parse(startedAt);
    const totalSec = Number.isNaN(start) ? 0 : Math.max(0, Math.floor((now - start) / 1000));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  function dayTone(d: DayHighlight): 'today' | 'soon' | 'anniv' {
    if (d.kind === 'countdown' && d.days_delta === 0) return 'today';
    if (d.kind === 'countdown' && d.days_delta > 0 && d.days_delta <= 7) return 'soon';
    return 'anniv';
  }

  async function stopTimer(t: ActiveTimer) {
    const key = `${t.habit_id}:${t.subproject_id}`;
    if (stoppingTimers.includes(key)) return;
    stoppingTimers = [...stoppingTimers, key];
    try {
      await Panel.stopHabitTimer(t.habit_id, t.subproject_id);
      error = '';
      await load();
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      stoppingTimers = stoppingTimers.filter((k) => k !== key);
    }
  }

  async function tapHabit(h: HabitChip) {
    if (!h.simple || !h.sub_id) {
      void Panel.openPage('/habits');
      return;
    }
    if (checkingHabits.includes(h.id)) return;
    checkingHabits = [...checkingHabits, h.id];
    const prevView = view;
    if (view) {
      view = {
        ...view,
        habits: (view.habits ?? []).map((it) =>
          it.id === h.id ? { ...it, done_today: true } : it,
        ),
      };
    }
    try {
      await Panel.quickCheckinHabit(h.id, h.sub_id, h.step || 1);
      error = '';
      await load();
    } catch (err) {
      view = prevView;
      error = err instanceof Error ? err.message : String(err);
    } finally {
      checkingHabits = checkingHabits.filter((id) => id !== h.id);
    }
  }

  function weatherHeadline(text: string): { primary: string; secondary: string } {
    const segs = text
      .split(' · ')
      .map((s) => s.trim())
      .filter(Boolean);
    if (segs.length <= 1) return { primary: segs[0] ?? text, secondary: '' };
    const temp = segs.find((s) => /\u00b0|\u2103|\u5ea6/.test(s));
    if (temp) {
      return {
        primary: temp,
        secondary: segs.filter((s) => s !== temp).join(' · '),
      };
    }
    return { primary: segs[0] ?? text, secondary: segs.slice(1).join(' · ') };
  }

  const weatherCard = $derived(weatherText ? weatherHeadline(weatherText) : null);

  function itemPriority(item: Item): number {
    if (item.done) return 0;
    if (item.important && item.urgent) return 3;
    if (item.important && !item.urgent) return 2;
    if (!item.important && item.urgent) return 1;
    return item.priority ?? 0;
  }

  async function onToggleTheme(event: MouseEvent) {
    try {
      await toggleTheme(event);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  async function loadTabData(target: PanelTab = tab) {
    if (!live) return;
    if (target === 'inbox') {
      if (!inboxLoaded) tabLoading = true;
      try {
        inboxItems = await Panel.inbox();
        inboxLoaded = true;
      } finally {
        tabLoading = false;
      }
    } else if (target === 'matrix') {
      if (!matrixLoaded) tabLoading = true;
      try {
        matrixView = await Panel.matrix();
        matrixLoaded = true;
      } finally {
        tabLoading = false;
      }
    }
  }

  async function load() {
    if (!live) {
      loading = false;
      return;
    }
    try {
      view = await Panel.today();
      if (typeof Panel.settingsData === 'function') {
        void Panel.settingsData()
          .then((sv) => syncLanguageFromSettings(sv?.settings?.['language']))
          .catch(() => {});
      }
      if (tab !== 'today') {
        await loadTabData(tab);
      }
      loadError = '';
    } catch (err) {
      loadError = err instanceof Error ? err.message : String(err);
    } finally {
      loading = false;
    }
  }

  async function switchTab(next: PanelTab) {
    tab = next;
    error = '';
    try {
      await loadTabData(next);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  async function toggle(id: string, done: boolean) {
    if (pending.includes(id)) return;
    pending = [...pending, id];
    const prevInbox = inboxItems;
    const prevMatrix = matrixView;
    try {
      if (tab === 'today' && view) {
        view = await toggleDone(view, id, done);
      } else if (tab === 'inbox') {
        inboxItems = inboxItems.map((it) => (it.id === id ? { ...it, done } : it));
        await Panel.setDone(id, done);
        void loadTabData('inbox');
      } else if (tab === 'matrix') {
        const flip = (list: Item[]) => list.map((it) => (it.id === id ? { ...it, done } : it));
        matrixView = {
          q1: flip(matrixView.q1),
          q2: flip(matrixView.q2),
          q3: flip(matrixView.q3),
          q4: flip(matrixView.q4),
        };
        await Panel.setDone(id, done);
        void loadTabData('matrix');
      } else {
        await Panel.setDone(id, done);
        await load();
      }
      error = '';
    } catch (err) {
      inboxItems = prevInbox;
      matrixView = prevMatrix;
      error = err instanceof Error ? err.message : String(err);
      await load();
    } finally {
      pending = pending.filter((value) => value !== id);
    }
  }

  async function add(text: string) {
    busy = true;
    const tempItem: Item = {
      id: `temp-${Date.now().toString(36)}`,
      title: text.trim(),
      done: false,
      pinned: false,
      carried: false,
      time: '',
      priority: 0,
      important: false,
      urgent: false,
      inbox: tab === 'inbox',
      subtask_done: 0,
      subtask_total: 0,
    };
    const prevInbox = inboxItems;
    const prevView = view;
    if (tab === 'inbox') {
      inboxItems = [tempItem, ...inboxItems];
    } else if (tab === 'today' && view) {
      view = { ...view, total: view.total + 1, items: [...view.items, tempItem] };
    }
    try {
      if (tab === 'inbox') {
        await Panel.quickAddInbox(text);
        await loadTabData('inbox');
      } else {
        await Panel.add(text);
        await load();
      }
      error = '';
    } catch (err) {
      inboxItems = prevInbox;
      view = prevView;
      error = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      busy = false;
    }
  }

  async function moveQuad(id: string, targetQuad: number) {
    if (pending.includes(id)) return;
    pending = [...pending, id];
    const prevMatrix = matrixView;
    const all = [...matrixView.q1, ...matrixView.q2, ...matrixView.q3, ...matrixView.q4];
    const found = all.find((it) => it.id === id);
    if (found) {
      const targetKey = (['q1', 'q2', 'q3', 'q4'][targetQuad - 1] ?? 'q4') as keyof MatrixView;
      const moved: Item = {
        ...found,
        important: targetQuad === 1 || targetQuad === 2,
        urgent: targetQuad === 1 || targetQuad === 3,
      };
      const strip = (list: Item[]) => list.filter((it) => it.id !== id);
      const next: MatrixView = {
        q1: strip(matrixView.q1),
        q2: strip(matrixView.q2),
        q3: strip(matrixView.q3),
        q4: strip(matrixView.q4),
      };
      next[targetKey] = [...next[targetKey], moved];
      matrixView = next;
    }
    try {
      await Panel.moveQuadrant(id, targetQuad);
      void loadTabData('matrix');
      error = '';
    } catch (err) {
      matrixView = prevMatrix;
      error = err instanceof Error ? err.message : String(err);
    } finally {
      pending = pending.filter((v) => v !== id);
    }
  }

  async function carryAll() {
    if (!view) return;
    try {
      view = await carryToday('');
      error = '';
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  function openSettings(settingsTab = '') {
    if (live) void Panel.openSettings(settingsTab);
  }

  function openFullWeb() {
    if (!live) return;
    Panel.openWebPath('/').catch((err) => {
      error = err instanceof Error ? err.message : String(err);
    });
  }

  async function refresh() {
    if (!live || refreshing) return;
    refreshing = true;
    try {
      await Panel.refreshAll();
      error = '';
      await load();
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      refreshing = false;
    }
  }

  async function reload() {
    await Promise.all([loadPrefs(), load()]);
  }

  function onPanelFocus() {
    keyboardNavigation = false;
    if (!loading) {
      error = '';
      void reload();
    }
  }

  onMount(() => {
    const stopAccessibility = watchAccessibility();
    const stopTheme = startTheme('system');
    const onStorage = (event: StorageEvent) => {
      if (event.key === LANG_STORAGE_KEY && view !== null && !refreshing) {
        void load();
      }
    };
    window.addEventListener('storage', onStorage);
    const timer = setInterval(() => {
      if (!refreshing && document.visibilityState === 'visible') void load();
    }, 10_000);
    void reload();
    return () => {
      window.removeEventListener('storage', onStorage);
      clearInterval(timer);
      stopAccessibility?.();
      stopTheme();
    };
  });
</script>

<svelte:window
  onfocus={onPanelFocus}
  onblur={() => (keyboardNavigation = false)}
  onpointerdown={() => (keyboardNavigation = false)}
  onkeydown={(event) => {
    if (event.key === 'Tab') keyboardNavigation = true;
  }}
/>

<main class:keyboard={keyboardNavigation}>
  <!-- Top compact toolbar -->
  <header class="topbar">
    <div class="brand-head">
      <BrandMark size={19} decorative />
      <span class="brand-name">Today</span>
    </div>

    <div class="topbar-right">
      <div class="actions">
        <button
          type="button"
          class="icon"
          aria-label={$isDark ? $t('app.switchToLight') : $t('app.switchToDark')}
          onclick={(e) => void onToggleTheme(e)}
        >
          {#if $isDark}
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="4" />
              <path
                d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"
              />
            </svg>
          {:else}
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
            </svg>
          {/if}
        </button>
        <button
          type="button"
          class="icon"
          aria-label={$t('common.refresh')}
          disabled={refreshing}
          onclick={refresh}
        >
          <svg class:spinning={refreshing} viewBox="0 0 24 24" aria-hidden="true">
            <path d="M21 12a9 9 0 1 1-2.64-6.36L21 8" />
            <path d="M21 3v5h-5" />
          </svg>
        </button>
        <button type="button" class="icon" aria-label={$t('app.openFullWeb')} onclick={openFullWeb}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M14 5h5v5M19 5l-8 8M19 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4" />
          </svg>
        </button>
        <button type="button" class="icon" aria-label={$t('app.settings')} onclick={() => openSettings()}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="m9.5 3-.6 2.3-1.6.9L5 5.6 2.5 10l1.7 1.7v1.8L2.5 15 5 19.4l2.3-.6 1.6.9.6 2.3h5l.6-2.3 1.6-.9 2.3.6 2.5-4.4-1.7-1.5v-1.8l1.7-1.7L19 5.6l-2.3.6-1.6-.9L14.5 3Z"
            /><circle cx="12" cy="12.5" r="3.2" />
          </svg>
        </button>
      </div>
    </div>
  </header>

  <!-- Quiet 2-cell summary strip -->
  {#if loading && !view}
    <section class="overview" aria-label={$t('app.loadingOverview')}>
      <div class="summary-grid single">
        <div class="tile tile-clock">
          <span class="ui-skeleton sk-date"></span>
          <div class="tile-foot">
            <span class="ui-skeleton sk-sub"></span>
          </div>
        </div>
      </div>
    </section>
  {:else}
    <section class="overview" aria-label={$t('app.overview')}>
      <div class="summary-grid" class:single={!weatherCard}>
        <div class="tile tile-clock" class:tile-clock-row={!weatherCard}>
          <div class="clock-main">
            <h1 class="date-heading">
              <span class="date-text">{view?.date ?? $t('app.today')}</span>{#if view?.weekday}{' '}<span class="wd">{view.weekday}</span>{/if}
            </h1>
            <div class="tile-foot">
              <span class="lunar">{view?.lunar || $t('app.todaySchedule')}</span>
              {#if weatherCard}
                <span class="inline-ratio" class:all-done={allTodayDone}>{doneCount}/{totalCount}</span>
              {/if}
            </div>
          </div>

          {#if !weatherCard}
            <div
              class="ring-wrap"
              role="progressbar"
              aria-label={$t('app.todayProgress')}
              aria-valuemin="0"
              aria-valuemax={Math.max(1, totalCount)}
              aria-valuenow={doneCount}
            >
              <svg class="mini-ring" viewBox="0 0 34 34" aria-hidden="true">
                <circle class="ring-track" cx="17" cy="17" r="14" />
                <circle
                  class="ring-fill"
                  class:all-done={allTodayDone}
                  cx="17"
                  cy="17"
                  r="14"
                  stroke-dasharray={ringCircumference}
                  stroke-dashoffset={ringDashOffset}
                />
              </svg>
              <div class="ring-meta">
                <span class="ring-ratio" class:all-done={allTodayDone}>{doneCount}/{totalCount}</span>
                <span class="ring-pct">{dayPercent}%</span>
              </div>
            </div>
          {:else}
            <div
              class="tile-meter"
              role="progressbar"
              aria-label={$t('app.todayProgress')}
              aria-valuemin="0"
              aria-valuemax={Math.max(1, totalCount)}
              aria-valuenow={doneCount}
            >
              <span
                class="tile-meter-fill"
                class:all-done={allTodayDone}
                style:width={`${dayPercent}%`}
              ></span>
            </div>
          {/if}
        </div>

        {#if weatherCard}
          <div class="tile tile-weather" aria-label={$t('app.weatherAria', { text: weatherText })}>
            <div class="weather-val">{weatherCard.primary}</div>
            <div class="tile-foot">
              <span class="weather-sub">{weatherCard.secondary || $t('app.liveWeather')}</span>
            </div>
          </div>
        {/if}
      </div>
    </section>
  {/if}

  {#if activeTimers.length > 0}
    <div class="timer-stack" aria-label={$t('app.activeTimers')}>
      {#each activeTimers as timer (`${timer.habit_id}:${timer.subproject_id}`)}
        {@const key = `${timer.habit_id}:${timer.subproject_id}`}
        <div class="timer-bar">
          <span class="timer-dot" aria-hidden="true"></span>
          <span class="timer-name">
            {timer.habit_name}{timer.subproject_name && timer.subproject_name !== timer.habit_name
              ? ` · ${timer.subproject_name}`
              : ''}
          </span>
          <span class="timer-clock">{formatTimerElapsed(timer.started_at, nowMs)}</span>
          <button
            type="button"
            class="timer-stop"
            aria-label={$t('app.stopTimerAria', { name: timer.habit_name })}
            disabled={stoppingTimers.includes(key)}
            onclick={() => void stopTimer(timer)}
          >
            {$t('app.stopTimer')}
          </button>
        </div>
      {/each}
    </div>
  {/if}

  <!-- Styled Segmented View Switcher with GPU sliding indicator -->
  <div class="seg-tabs" role="tablist" aria-label={$t('app.viewSwitch')}>
    <span
      class="seg-thumb"
      aria-hidden="true"
      style:transform={`translate3d(${tabIndex * 100}%, 0, 0)`}
    ></span>
    <button
      type="button"
      role="tab"
      aria-selected={tab === 'today'}
      class:active={tab === 'today'}
      onclick={() => switchTab('today')}
    >
      {$t('app.tabToday')}
    </button>
    <button
      type="button"
      role="tab"
      aria-selected={tab === 'inbox'}
      class:active={tab === 'inbox'}
      onclick={() => switchTab('inbox')}
    >
      {$t('app.tabInbox')}
    </button>
    <button
      type="button"
      role="tab"
      aria-selected={tab === 'matrix'}
      class:active={tab === 'matrix'}
      onclick={() => switchTab('matrix')}
    >
      {$t('app.tabMatrix')}
    </button>
  </div>

  {#if tab !== 'matrix'}
    <QuickAdd {busy} placeholder={tab === 'inbox' ? $t('app.addInboxPlaceholder') : $t('app.addTodayPlaceholder')} onsubmit={add} />
  {/if}

  {#if tab === 'today' && todayHabits.length > 0}
    <section class="habits-strip" aria-label={$t('app.todayHabits')}>
      <div class="strip-head">
        <div class="strip-title-wrap">
          <span class="strip-title">{$t('app.todayHabits')}</span>
          {#if allHabitsDone}
            <span class="strip-all-done">{$t('app.allHabitsDone')}</span>
          {/if}
        </div>
        <button type="button" class="strip-more" onclick={() => void Panel.openPage('/habits')}>
          {$t('common.all')}
        </button>
      </div>
      <div class="habit-chips">
        {#each todayHabits as h (h.id)}
          <button
            type="button"
            class="habit-chip"
            class:done={h.done_today}
            disabled={checkingHabits.includes(h.id)}
            onclick={() => void tapHabit(h)}
          >
            {#if h.done_today}
              <svg class="habit-ico" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M3.4 8.2 6.4 11.2 12.6 4.6" />
              </svg>
            {:else}
              <svg class="habit-ico flame" viewBox="0 0 16 16" aria-hidden="true">
                <path
                  d="M8.5 1.8c.4 2.1 2.7 3.4 2.7 6.3A3.5 3.5 0 0 1 8 11.7a3.4 3.4 0 0 1-3.2-3.4c0-1.6.9-2.8 1.8-3.6-.1 1 .4 1.6 1 1.7.3-1.6-.1-3 .9-4.6Z"
                />
              </svg>
            {/if}
            <span class="habit-name">{h.name}</span>
            {#if h.has_timer && !h.done_today}
              <span class="habit-timer-dot" aria-label={$t('app.timerRunning')}></span>
            {/if}
          </button>
        {/each}
      </div>
    </section>
  {/if}

  {#if tab === 'today' && visibleDays.length > 0}
    <div class="days-strip" aria-label={$t('app.daysStripAria')}>
      {#each visibleDays as d (d.id)}
        <button type="button" class="day-row" onclick={() => void Panel.openPage('/days')}>
          <svg class="day-ico" viewBox="0 0 16 16" aria-hidden="true">
            <path d="m8 2 1.7 3.6 4 .5-2.9 2.8.7 4L8 11l-3.5 1.9.7-4-2.9-2.8 4-.5Z" />
          </svg>
          <span class="day-title">{d.title}</span>
          <span class={`day-pill ${dayTone(d)}`}>{d.label}</span>
        </button>
      {/each}
      {#if highlightDays.length > 2}
        <button type="button" class="day-more" onclick={() => void Panel.openPage('/days')}>
          {$t('common.all')}
        </button>
      {/if}
    </div>
  {/if}

  {#if !live}<p class="hint">{$t('app.openFromTrayHint')}</p>{/if}

  {#key tab}
    <div class="panel-stage">
      {#if tab === 'today'}
        {#if view && view.carried.length > 0}
          <div class="carry">
            <span>{$t('app.carriedBanner', { count: view.carried.length })}</span>
            <button type="button" onclick={carryAll}>{$t('app.moveToToday')}</button>
          </div>
        {/if}

        {#if loading}
          <Card>
            <div class="skeleton" role="status" aria-label={$t('app.loadingTasks')}>
              {#each [0, 1, 2, 3] as i (i)}
                <div class="sk-row">
                  <span class="ui-skeleton sk-check"></span>
                  <span class="ui-skeleton sk-title" class:short={i % 2 === 1}></span>
                  <span class="ui-skeleton sk-time"></span>
                </div>
              {/each}
            </div>
          </Card>
        {:else if view?.items.length}
          <div class="scroll today-scroll">
            {#if openTodayItems.length === 0}
              <div class="all-done-bar">
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M3.4 8.2 6.4 11.2 12.6 4.6" />
                </svg>
                <span>{$t('app.allTasksDone')}</span>
              </div>
            {:else}
              <Card>
                {#each openTodayItems as item, i (item.id)}
                  <div
                    class="item"
                    style:--row-delay={`${Math.min(i * 25, 150)}ms`}
                  >
                    <Check
                      checked={item.done}
                      priority={itemPriority(item)}
                      disabled={pending.includes(item.id)}
                      label={item.done ? $t('app.markUndoneTitle', { title: item.title }) : $t('app.markDoneTitle', { title: item.title })}
                      onchange={(next) => toggle(item.id, next)}
                    />
                    <button
                      type="button"
                      class="label"
                      aria-label={$t('app.editTitle', { title: item.title })}
                      onclick={() => void Panel.openPage(`/?item=${encodeURIComponent(item.id)}`)}
                    >
                      <span class="title">{item.title}</span>
                      {#if item.subtask_total > 0}
                        <span class="sub-ratio">{item.subtask_done}/{item.subtask_total}</span>
                      {/if}
                      {#if item.pinned}<svg
                          class="pin"
                          viewBox="0 0 16 16"
                          role="img"
                          aria-label={$t('app.pinned')}
                        >
                          <path d="M5 2h6l-1 4 3 3v1H9v4l-2-2v-2H3V9l3-3Z" />
                        </svg>{/if}
                      {#if !item.done && item.reminder}
                        <span class="reminder" aria-label={$t('app.reminderAria', { time: item.reminder })}>
                          <svg viewBox="0 0 16 16" aria-hidden="true">
                            <path d="M8 2a4 4 0 0 0-4 4v2.6L2.8 11h10.4L12 8.6V6a4 4 0 0 0-4-4Z" />
                            <path d="M6.6 13a1.5 1.5 0 0 0 2.8 0" />
                          </svg>
                          <span>{item.reminder}</span>
                        </span>
                      {/if}
                      {#if item.time}<span class="time">{item.time}</span>{/if}
                      {#if carriedDay(view?.carried ?? [], item.id)}<span class="carried-dot">
                          {$t('app.carriedBadge')}
                        </span>{/if}
                    </button>
                  </div>
                {/each}
              </Card>
            {/if}

            {#if doneTodayItems.length > 0}
              <Card>
                <button
                  type="button"
                  class="done-toggle"
                  aria-expanded={showDoneToday}
                  onclick={() => (showDoneToday = !showDoneToday)}
                >
                  <svg class="chev" class:open={showDoneToday} viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M6 3.5 10.5 8 6 12.5" />
                  </svg>
                  <span>{$t('app.doneSection', { count: doneTodayItems.length })}</span>
                </button>
                {#if showDoneToday}
                  {#each doneTodayItems as item, i (item.id)}
                    <div
                      class="item done"
                      style:--row-delay={`${Math.min(i * 25, 150)}ms`}
                    >
                      <Check
                        checked={item.done}
                        priority={itemPriority(item)}
                        disabled={pending.includes(item.id)}
                        label={item.done ? $t('app.markUndoneTitle', { title: item.title }) : $t('app.markDoneTitle', { title: item.title })}
                        onchange={(next) => toggle(item.id, next)}
                      />
                      <button
                        type="button"
                        class="label"
                        aria-label={$t('app.editTitle', { title: item.title })}
                        onclick={() => void Panel.openPage(`/?item=${encodeURIComponent(item.id)}`)}
                      >
                        <span class="title">{item.title}</span>
                        {#if item.subtask_total > 0}
                          <span class="sub-ratio">{item.subtask_done}/{item.subtask_total}</span>
                        {/if}
                        {#if item.time}<span class="time">{item.time}</span>{/if}
                      </button>
                    </div>
                  {/each}
                {/if}
              </Card>
            {/if}
          </div>
        {:else if view && !loadError}
          <div class="empty-state">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <rect x="4" y="5" width="16" height="15" rx="3" />
              <path d="M8 3v4M16 3v4M9 13l2 2 4-4" />
            </svg>
            <p>{$t('app.todayEmpty')}</p>
          </div>
        {/if}
      {:else if tab === 'inbox'}
        {#if tabLoading && !inboxLoaded}
          <Card>
            <div class="skeleton" role="status" aria-label={$t('app.loadingInbox')}>
              {#each [0, 1, 2] as i (i)}
                <div class="sk-row">
                  <span class="ui-skeleton sk-check"></span>
                  <span class="ui-skeleton sk-title" class:short={i === 1}></span>
                </div>
              {/each}
            </div>
          </Card>
        {:else if inboxItems.length}
          <div class="scroll">
            <Card>
              {#each inboxItems as item, i (item.id)}
                <div
                  class="item"
                  class:done={item.done}
                  style:--row-delay={`${Math.min(i * 25, 150)}ms`}
                >
                  <Check
                    checked={item.done}
                    priority={itemPriority(item)}
                    disabled={pending.includes(item.id)}
                    label={item.done ? $t('app.markUndoneTitle', { title: item.title }) : $t('app.markDoneTitle', { title: item.title })}
                    onchange={(next) => toggle(item.id, next)}
                  />
                  <button
                    type="button"
                    class="label"
                    aria-label={$t('app.editTitle', { title: item.title })}
                    onclick={() => void Panel.openPage(`/?item=${encodeURIComponent(item.id)}`)}
                  >
                    <span class="title">{item.title}</span>
                    {#if item.subtask_total > 0}
                      <span class="sub-ratio">{item.subtask_done}/{item.subtask_total}</span>
                    {/if}
                    {#if !item.done && item.reminder}
                      <span class="reminder" aria-label={$t('app.reminderAria', { time: item.reminder })}>
                        <svg viewBox="0 0 16 16" aria-hidden="true">
                          <path d="M8 2a4 4 0 0 0-4 4v2.6L2.8 11h10.4L12 8.6V6a4 4 0 0 0-4-4Z" />
                          <path d="M6.6 13a1.5 1.5 0 0 0 2.8 0" />
                        </svg>
                        <span>{item.reminder}</span>
                      </span>
                    {/if}
                  </button>
                </div>
              {/each}
            </Card>
          </div>
        {:else}
          <div class="empty-state">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 13h4l2 3h4l2-3h4v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" />
              <path d="M4 13l2.5-7h11L20 13" />
            </svg>
            <p>{$t('app.inboxEmpty')}</p>
          </div>
        {/if}
      {:else}
        {#if tabLoading && !matrixLoaded}
          <div class="sk-matrix-view" role="status" aria-label={$t('app.loadingMatrix')}>
            <div class="sk-matrix">
              {#each QUAD_META as q (q.key)}
                <div class="sk-quad-tab">
                  <div class="sk-quad-tab-head">
                    <span class="ui-skeleton sk-dot"></span>
                    <span class="ui-skeleton sk-qtitle"></span>
                    <span class="ui-skeleton sk-badge"></span>
                  </div>
                  <span class="ui-skeleton sk-bar"></span>
                </div>
              {/each}
            </div>
            <Card>
              <div class="sk-quad">
                <div class="sk-quad-head">
                  <span class="ui-skeleton sk-dot"></span>
                  <span class="ui-skeleton sk-qtitle"></span>
                </div>
                <div class="sk-row">
                  <span class="ui-skeleton sk-check"></span>
                  <span class="ui-skeleton sk-title"></span>
                </div>
                <div class="sk-row">
                  <span class="ui-skeleton sk-check"></span>
                  <span class="ui-skeleton sk-title"></span>
                </div>
              </div>
            </Card>
          </div>
        {:else}
          <div class="quad-switcher" role="group" aria-label={$t('app.tabMatrix')}>
            {#each QUAD_META as q (q.key)}
              {@const list = matrixView[q.key] ?? []}
              {@const ratio = totalMatrixCount > 0 ? Math.round((list.length / totalMatrixCount) * 100) : 0}
              {@const selected = activeQuad === q.key}
              <button
                type="button"
                class="quad-tab"
                class:active={selected}
                aria-pressed={selected}
                style:--quad-color={q.color}
                style:--quad-soft={q.soft}
                onclick={() => (activeQuad = q.key)}
              >
                <span class="quad-tab-head">
                  <span class="quad-dot" style:background={q.color} aria-hidden="true"></span>
                  <span class="quad-tab-label">{q.label}</span>
                  <span class="quad-tab-count">{list.length}</span>
                </span>
                <span class="quad-tab-track" aria-hidden="true">
                  <span class="quad-tab-fill" style:width={`${ratio}%`}></span>
                </span>
              </button>
            {/each}
          </div>

          <div class="scroll matrix-scroll">
            {#key activeQuad}
              {@const q = activeQuadMeta}
              {@const list = activeQuadList}
              {#if q}
              <div class="quad-stage">
                <Card>
                  <div class="quad-head" style:background={q.soft}>
                    <span class="quad-dot" style:background={q.color} aria-hidden="true"></span>
                    <span class="quad-title" style:color={q.color}>{q.label}</span>
                    <span class="quad-count">{list.length}</span>
                  </div>
                  {#if list.length === 0}
                    <p class="quad-empty">{$t('app.quadEmpty')}</p>
                  {:else}
                    {#each list as item, i (item.id)}
                      <div
                        class="item"
                        class:done={item.done}
                        style:--row-delay={`${Math.min(i * 25, 150)}ms`}
                      >
                        <Check
                          checked={item.done}
                          priority={itemPriority(item)}
                          disabled={pending.includes(item.id)}
                          label={item.done ? $t('app.markUndoneTitle', { title: item.title }) : $t('app.markDoneTitle', { title: item.title })}
                          onchange={(next) => toggle(item.id, next)}
                        />
                        <button
                          type="button"
                          class="label"
                          onclick={() => void Panel.openPage(`/?item=${encodeURIComponent(item.id)}`)}
                        >
                          <span class="title">{item.title}</span>
                          {#if item.subtask_total > 0}
                            <span class="sub-ratio">{item.subtask_done}/{item.subtask_total}</span>
                          {/if}
                          {#if !item.done && item.reminder}
                            <span class="reminder" aria-label={$t('app.reminderAria', { time: item.reminder })}>
                              <svg viewBox="0 0 16 16" aria-hidden="true">
                                <path d="M8 2a4 4 0 0 0-4 4v2.6L2.8 11h10.4L12 8.6V6a4 4 0 0 0-4-4Z" />
                                <path d="M6.6 13a1.5 1.5 0 0 0 2.8 0" />
                              </svg>
                              <span>{item.reminder}</span>
                            </span>
                          {/if}
                        </button>
                        <div class="quad-moves" aria-label={$t('app.moveToQuad')}>
                          {#each QUAD_META.filter((m) => m.num !== q.num) as target (target.num)}
                            <button
                              type="button"
                              class="quad-move"
                              disabled={pending.includes(item.id)}
                              onclick={() => moveQuad(item.id, target.num)}
                            >
                              {target.code}
                            </button>
                          {/each}
                        </div>
                      </div>
                    {/each}
                  {/if}
                </Card>
              </div>
              {/if}
            {/key}
          </div>
        {/if}
      {/if}
    </div>
  {/key}

  <Toast
    message={error || loadError}
    tone="error"
    bottom="54px"
    onclose={() => {
      error = '';
      loadError = '';
    }}
  />

  <footer>
    <div class="devices">
      {#if (view?.devices ?? []).length > 0}
        {#each view?.devices ?? [] as device (device.id)}
          {@const metaText = device.online
            ? [device.battery, device.climate].filter(Boolean).join(' · ') || device.since || $t('common.online')
            : $t('common.offline')}
          <button
            type="button"
            class="device-chip"
            class:offline={!device.online}
            onclick={() => openSettings('devices')}
          >
            <Dot
              tone={device.online ? 'ok' : 'warn'}
              colorBlind={$blind}
              label={device.online ? $t('common.online') : $t('common.offline')}
            />
            <span class="who">{device.name}</span>
            <span class="meta">{metaText}</span>
          </button>
        {/each}
      {:else}
        <button type="button" class="link" onclick={() => openSettings('devices')}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <rect x="2" y="3" width="12" height="9" rx="1.5" />
            <path d="M5 14h6" />
          </svg>
          {$t('app.manageDisplays')}
        </button>
      {/if}
    </div>
    <button type="button" class="open-web" onclick={() => void Panel.openPage('/')}>
      <span>{$t('app.fullSchedule')}</span>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 12 12 4M5 4h7v7" /></svg>
    </button>
  </footer>
</main>

<style>
  main:not(.keyboard) :global(button:focus-visible) {
    outline: none;
    box-shadow: none;
  }
  main {
    display: flex;
    flex-direction: column;
    gap: 10px;
    width: 376px;
    max-width: 100%;
    padding: 12px 13px 11px;
    color: var(--fg);
  }

  /* Toolbar */
  .topbar {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .brand-head {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
  }
  .brand-name {
    font-size: 13.5px;
    font-weight: 800;
    letter-spacing: -0.02em;
    color: var(--fg);
  }
  .topbar-right {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .icon {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--ctl-fg);
    cursor: pointer;
    transition:
      background 180ms var(--ease-out),
      color 180ms var(--ease-out),
      transform 180ms var(--ease-out);
  }
  .icon:hover {
    background: var(--pill);
    color: var(--fg);
    box-shadow: inset 0 0 0 1px var(--line);
  }
  .icon:active {
    transform: scale(0.92);
  }
  .icon:focus-visible {
    background: var(--pill);
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .icon svg {
    width: 14.5px;
    height: 14.5px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.75;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .spinning {
    animation: spin 0.8s linear infinite;
    transform-origin: center;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  /* Quiet 2-cell summary strip */
  .overview {
    display: flex;
    flex-shrink: 0;
    flex-direction: column;
    gap: 8px;
  }
  .summary-grid {
    display: grid;
    grid-template-columns: 1.25fr 1fr;
    gap: 8px;
  }
  .summary-grid.single {
    grid-template-columns: 1fr;
  }
  .tile {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    min-height: 54px;
    padding: 9px 12px;
    border-radius: var(--radius-md);
    border: 1px solid var(--line);
    background: var(--surface);
    color: var(--fg);
    overflow: hidden;
  }
  .tile-clock {
    background: linear-gradient(
      180deg,
      color-mix(in srgb, var(--accent-soft) 52%, var(--surface)) 0%,
      var(--surface) 78%
    );
    border-color: color-mix(in srgb, var(--accent) 20%, var(--line));
  }
  .tile-clock-row {
    flex-direction: row;
    align-items: center;
    gap: 12px;
  }
  .clock-main {
    min-width: 0;
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .date-heading {
    margin: 0;
    display: flex;
    align-items: baseline;
    flex-wrap: nowrap;
    white-space: nowrap;
    line-height: 1.15;
    color: var(--fg);
  }
  .date-text {
    font-size: 16px;
    font-weight: 700;
    letter-spacing: -0.02em;
    font-variant-numeric: tabular-nums;
  }
  .wd {
    margin-left: 4px;
    font-size: 12px;
    font-weight: 500;
    color: var(--muted);
  }
  .tile-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    margin-top: 4px;
  }
  .lunar,
  .weather-sub {
    font-size: 11px;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .inline-ratio {
    flex: none;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10.5px;
    font-weight: 600;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .inline-ratio.all-done {
    color: var(--success);
  }
  .ring-wrap {
    flex: none;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .mini-ring {
    width: 34px;
    height: 34px;
    transform: rotate(-90deg);
  }
  .ring-track {
    fill: none;
    stroke: var(--pill);
    stroke-width: 3.2;
  }
  .ring-fill {
    fill: none;
    stroke: var(--accent);
    stroke-width: 3.2;
    stroke-linecap: round;
    transition:
      stroke-dashoffset 320ms var(--ease-out),
      stroke 220ms var(--ease-out);
  }
  .ring-fill.all-done {
    stroke: var(--success);
  }
  .ring-meta {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    line-height: 1.15;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-variant-numeric: tabular-nums;
  }
  .ring-ratio {
    font-size: 12px;
    font-weight: 700;
    color: var(--fg);
  }
  .ring-ratio.all-done {
    color: var(--success);
  }
  .ring-pct {
    font-size: 10px;
    font-weight: 500;
    color: var(--muted);
  }
  .tile-meter {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 2.5px;
    background: var(--pill);
  }
  .tile-meter-fill {
    display: block;
    height: 100%;
    background: var(--accent);
    transition:
      width 300ms var(--ease-out),
      background 220ms var(--ease-out);
  }
  .tile-meter-fill.all-done {
    background: var(--success);
  }
  .weather-val {
    font-size: 18px;
    font-weight: 700;
    line-height: 1.1;
    letter-spacing: -0.025em;
    color: var(--fg);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-variant-numeric: tabular-nums;
  }

  /* Live positive habit timers */
  .timer-stack {
    display: flex;
    flex-shrink: 0;
    flex-direction: column;
    gap: 5px;
  }
  .timer-bar {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 6px 8px 6px 10px;
    border-radius: 9px;
    border: 1px solid color-mix(in srgb, var(--accent) 26%, var(--line));
    background: color-mix(in srgb, var(--accent-soft) 58%, var(--surface));
    font-size: 12px;
  }
  .timer-dot {
    width: 6px;
    height: 6px;
    flex: none;
    border-radius: 999px;
    background: var(--accent);
  }
  .timer-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 500;
    color: var(--fg);
  }
  .timer-clock {
    flex: none;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--accent);
    font-variant-numeric: tabular-nums;
  }
  .timer-stop {
    flex: none;
    height: 22px;
    padding: 0 8px;
    border: 0;
    border-radius: 6px;
    background: var(--accent);
    color: var(--accent-fg);
    font: inherit;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    transition: opacity 160ms var(--ease-out);
  }
  .timer-stop:hover:not(:disabled) {
    filter: brightness(1.06);
  }
  .timer-stop:disabled {
    opacity: 0.55;
    cursor: default;
  }

  /* Compact habit check-in strip */
  .habits-strip {
    display: flex;
    flex-shrink: 0;
    flex-direction: column;
    gap: 5px;
  }
  .strip-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 2px;
  }
  .strip-title-wrap {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .strip-title {
    font-size: 11px;
    font-weight: 600;
    color: var(--muted);
  }
  .strip-all-done {
    font-size: 10.5px;
    font-weight: 600;
    color: var(--success);
  }
  .strip-more,
  .day-more {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--muted);
    font: inherit;
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
  }
  .strip-more:hover,
  .day-more:hover {
    color: var(--fg);
  }
  .habit-chips {
    display: flex;
    align-items: center;
    gap: 6px;
    overflow-x: auto;
    scrollbar-width: none;
    padding: 1px 0;
  }
  .habit-chips::-webkit-scrollbar {
    display: none;
  }
  .habit-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex: none;
    height: 27px;
    padding: 0 9px;
    border-radius: 999px;
    border: 1px solid var(--line);
    background: var(--surface);
    color: var(--fg);
    font: inherit;
    font-size: 11.5px;
    font-weight: 500;
    cursor: pointer;
    transition:
      background 160ms var(--ease-out),
      border-color 160ms var(--ease-out),
      color 160ms var(--ease-out);
  }
  .habit-chip:hover:not(:disabled) {
    border-color: var(--line-strong);
  }
  .habit-chip.done {
    border-color: var(--accent-line);
    background: var(--accent-soft);
    color: var(--accent);
  }
  .habit-chip:disabled {
    opacity: 0.6;
    cursor: default;
  }
  .habit-ico {
    width: 12px;
    height: 12px;
    flex: none;
    fill: none;
    stroke: currentColor;
    stroke-width: 2.2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .habit-ico.flame {
    stroke: var(--accent);
    stroke-width: 1.8;
  }
  .habit-name {
    white-space: nowrap;
  }
  .habit-timer-dot {
    width: 5px;
    height: 5px;
    border-radius: 999px;
    background: var(--accent);
    flex: none;
  }

  /* Compact countdown / anniversary strip */
  .days-strip {
    display: flex;
    flex-shrink: 0;
    flex-direction: column;
    overflow: hidden;
    border-radius: 9px;
    border: 1px solid var(--line);
    background: var(--surface);
  }
  .day-row {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    padding: 6px 10px;
    border: 0;
    border-top: 1px solid var(--line-2);
    background: transparent;
    color: var(--fg);
    font: inherit;
    font-size: 11.5px;
    text-align: left;
    cursor: pointer;
    transition: background 160ms var(--ease-out);
  }
  .day-row:first-child {
    border-top: 0;
  }
  .day-row:hover {
    background: var(--card-2);
  }
  .day-ico {
    width: 12px;
    height: 12px;
    flex: none;
    fill: none;
    stroke: var(--accent);
    stroke-width: 1.8;
    stroke-linejoin: round;
  }
  .day-title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 500;
  }
  .day-pill {
    flex: none;
    padding: 1px 6px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .day-pill.today {
    background: var(--error-soft);
    color: var(--error);
  }
  .day-pill.soon {
    background: var(--warning-soft);
    color: var(--warning);
  }
  .day-pill.anniv {
    background: var(--success-soft);
    color: var(--success);
  }
  .day-more {
    padding: 4px 10px;
    border-top: 1px solid var(--line-2);
    text-align: right;
  }

  .reminder {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    flex: none;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10.5px;
    color: var(--accent);
    font-variant-numeric: tabular-nums;
  }
  .reminder svg {
    width: 11px;
    height: 11px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.75;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  /* Segmented View Switcher with GPU sliding thumb */
  .seg-tabs {
    position: relative;
    display: grid;
    flex-shrink: 0;
    grid-template-columns: repeat(3, 1fr);
    padding: 2px;
    border: 1px solid var(--line);
    border-radius: 9px;
    background: var(--pill);
  }
  .seg-thumb {
    position: absolute;
    top: 2px;
    bottom: 2px;
    left: 2px;
    width: calc((100% - 4px) / 3);
    border-radius: 7px;
    background: var(--thumb);
    box-shadow: var(--shadow-thumb);
    pointer-events: none;
    transition: transform 300ms var(--ease-out, ease);
  }
  .seg-tabs button {
    position: relative;
    z-index: 1;
    height: 26px;
    border: 0;
    border-radius: 7px;
    background: transparent;
    color: var(--muted);
    font: inherit;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition: color var(--dur-fast, 130ms) var(--ease-out, ease);
  }
  .seg-tabs button:hover:not(.active) {
    color: var(--fg);
  }
  .seg-tabs button.active {
    color: var(--fg);
    font-weight: 600;
  }

  .panel-stage {
    display: flex;
    flex-direction: column;
    gap: 8px;
    animation: panel-enter 280ms var(--ease-out, ease) backwards;
  }
  @keyframes panel-enter {
    from {
      opacity: 0;
      transform: translateY(10px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }
  @keyframes row-enter {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .seg-thumb,
    .panel-stage,
    .quad-stage,
    .quad-tab-fill,
    .quad-moves,
    .item,
    .ring-fill,
    .tile-meter-fill,
    .done-toggle .chev {
      transition: none;
      animation: none;
    }
  }

  .scroll {
    max-height: 270px;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding-bottom: 2px;
    border-radius: var(--radius-surface);
  }
  .quad-switcher {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
    flex-shrink: 0;
  }
  .quad-tab {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    padding: 7px 9px;
    border-radius: 9px;
    border: 1px solid var(--line);
    background: var(--surface);
    color: var(--fg);
    font: inherit;
    text-align: left;
    cursor: pointer;
    transition:
      background 180ms var(--ease-out),
      border-color 180ms var(--ease-out),
      transform 140ms var(--ease-out);
  }
  .quad-tab:hover:not(.active) {
    border-color: var(--line-strong);
  }
  .quad-tab:active {
    transform: scale(0.98);
  }
  .quad-tab:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .quad-tab.active {
    background: var(--quad-soft);
    border-color: color-mix(in srgb, var(--quad-color) 45%, transparent);
  }
  .quad-tab-head {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
  }
  .quad-tab-label {
    min-width: 0;
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--fg);
  }
  .quad-tab.active .quad-tab-label {
    color: var(--quad-color);
  }
  .quad-tab-count {
    flex: none;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 13px;
    font-weight: 700;
    line-height: 1;
    color: var(--fg);
    font-variant-numeric: tabular-nums;
  }
  .quad-tab.active .quad-tab-count {
    color: var(--quad-color);
  }
  .quad-tab-track {
    width: 100%;
    height: 3px;
    overflow: hidden;
    border-radius: 999px;
    background: var(--surface-2);
  }
  .quad-tab-fill {
    display: block;
    height: 100%;
    border-radius: 999px;
    background: var(--quad-color);
    transition: width 260ms var(--ease-out);
  }
  .quad-stage {
    flex-shrink: 0;
    animation: quad-fade 180ms var(--ease-out) both;
  }
  @keyframes quad-fade {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
  .matrix-scroll {
    display: flex;
    flex-direction: column;
    gap: 8px;
    max-height: 230px;
  }
  .today-scroll {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .today-scroll > :global(*),
  .matrix-scroll > :global(*) {
    flex-shrink: 0;
  }
  .all-done-bar {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 9px 12px;
    border-radius: var(--radius-surface);
    border: 1px solid color-mix(in srgb, var(--success) 24%, var(--line));
    background: color-mix(in srgb, var(--success-soft) 45%, var(--surface));
    color: var(--fg);
    font-size: 12.5px;
    font-weight: 600;
  }
  .all-done-bar svg {
    width: 14px;
    height: 14px;
    flex: none;
    fill: none;
    stroke: var(--success);
    stroke-width: 2.4;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .done-toggle {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    min-height: 32px;
    padding: 6px 10px;
    border: 0;
    background: transparent;
    color: var(--muted);
    font: inherit;
    font-size: 11.5px;
    font-weight: 600;
    text-align: left;
    cursor: pointer;
    transition: background 180ms var(--ease-out), color 180ms var(--ease-out);
  }
  .done-toggle:hover {
    background: var(--card-2);
    color: var(--fg);
  }
  .done-toggle .chev {
    width: 12px;
    height: 12px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
    transition: transform 200ms var(--ease-out);
  }
  .done-toggle .chev.open {
    transform: rotate(90deg);
  }
  .quad-head {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--line-2);
  }
  .quad-dot {
    width: 7px;
    height: 7px;
    flex: none;
    border-radius: 999px;
  }
  .quad-title {
    font-size: 11.5px;
    font-weight: 600;
  }
  .quad-count {
    margin-left: auto;
    font-size: 11px;
    font-weight: 600;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .quad-empty {
    margin: 0;
    padding: 10px 12px;
    font-size: 11.5px;
    color: var(--muted);
  }
  .quad-moves {
    display: flex;
    gap: 2px;
    flex: none;
    padding: 3px 2px;
    margin: -3px -2px;
    opacity: 0;
    max-width: 0;
    overflow: hidden;
    pointer-events: none;
    transition:
      opacity 160ms var(--ease-out),
      max-width 180ms var(--ease-out);
  }
  .item:hover .quad-moves,
  .item:focus-within .quad-moves {
    opacity: 1;
    max-width: 92px;
    pointer-events: auto;
  }
  .quad-move {
    padding: 1px 4px;
    border: 1px solid var(--line);
    border-radius: 3px;
    background: var(--card-2);
    color: var(--muted);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 9.5px;
    font-weight: 600;
    cursor: pointer;
    transition:
      border-color 180ms var(--ease-out),
      color 180ms var(--ease-out),
      background 180ms var(--ease-out),
      transform 180ms var(--ease-out);
  }
  .quad-move:hover {
    border-color: var(--ink);
    color: var(--fg);
  }
  .quad-move:active {
    transform: scale(0.92);
  }
  .carry {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    border-radius: var(--radius-control);
    background: var(--accent-soft);
    font-size: 11.5px;
    color: var(--fg);
  }
  .carry button {
    border: 0;
    background: transparent;
    padding: 0;
    color: var(--accent);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }
  .carry button:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .item {
    position: relative;
    display: flex;
    align-items: center;
    gap: 9px;
    min-height: 36px;
    padding: 0 10px;
    border-top: 1px solid var(--line-2);
    animation: row-enter 260ms var(--ease-out) var(--row-delay, 0ms) both;
    transition:
      background 220ms var(--ease-out),
      border-color 220ms var(--ease-out);
  }
  .item:hover {
    background: var(--card-2);
  }
  .item:first-child {
    border-top: 0;
  }
  .label {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 7px 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12.5px;
    font-weight: 500;
    transition:
      color 260ms var(--ease-out, ease),
      opacity 260ms var(--ease-out, ease);
  }
  .item.done .title {
    color: var(--muted);
    opacity: 0.72;
    text-decoration: line-through;
  }
  .sub-ratio {
    flex: none;
    padding: 0 4px;
    border-radius: 3px;
    background: var(--surface-2);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10px;
    color: var(--fg-2);
    font-variant-numeric: tabular-nums;
  }
  .time {
    flex: none;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .carried-dot {
    flex: none;
    padding: 0 3px;
    border-radius: 3px;
    background: var(--accent-soft);
    color: var(--accent);
    font-size: 10px;
    font-weight: 600;
  }
  .pin {
    width: 12px;
    height: 12px;
    flex: none;
    fill: var(--accent);
  }

  /* Quiet unboxed empty state */
  .empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 26px 12px 22px;
    color: var(--muted);
  }
  .empty-state svg {
    width: 24px;
    height: 24px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
    opacity: 0.55;
  }
  .empty-state p {
    margin: 0;
    font-size: 12px;
    opacity: 0.85;
  }
  .hint {
    margin: 0;
    padding: 4px 0;
    text-align: center;
    font-size: 11.5px;
    color: var(--muted);
  }
  .skeleton {
    display: flex;
    flex-direction: column;
  }
  .sk-row {
    display: flex;
    align-items: center;
    gap: 9px;
    min-height: var(--row);
    padding: 0 10px 0 13px;
    border-top: 1px solid var(--line-2);
  }
  .sk-row:first-child {
    border-top: 0;
  }
  .sk-check {
    width: 18px;
    height: 18px;
    border-radius: 5px;
    flex: none;
  }
  .sk-title {
    height: 12px;
    flex: 1;
    max-width: 72%;
  }
  .sk-title.short {
    max-width: 48%;
  }
  .sk-time {
    width: 34px;
    height: 14px;
    border-radius: 4px;
    margin-left: auto;
    flex: none;
  }
  .sk-date {
    width: 66%;
    height: 24px;
    border-radius: 6px;
  }
  .sk-sub {
    width: 58%;
    height: 10px;
    border-radius: 999px;
  }
  .sk-matrix-view {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .sk-matrix {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
  }
  .sk-quad-tab {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px 9px;
    border-radius: 9px;
    border: 1px solid var(--line);
    background: var(--surface);
  }
  .sk-quad-tab-head {
    display: flex;
    align-items: center;
    gap: 5px;
  }
  .sk-dot {
    width: 7px;
    height: 7px;
    flex: none;
    border-radius: 999px;
  }
  .sk-bar {
    width: 100%;
    height: 3px;
    border-radius: 999px;
  }
  .sk-quad {
    display: flex;
    flex-direction: column;
  }
  .sk-quad-head {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 7px 10px;
    border-bottom: 1px solid var(--line-2);
  }
  .sk-badge {
    width: 16px;
    height: 12px;
    margin-left: auto;
    border-radius: 3px;
  }
  .sk-qtitle {
    width: 56%;
    height: 11px;
    border-radius: 4px;
  }

  /* Refined footer */
  footer {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-top: 7px;
    border-top: 1px solid var(--line-2);
    font-size: 11.5px;
    color: var(--muted);
  }
  .devices {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }
  .device-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 24px;
    padding: 0 8px;
    border: 1px solid var(--line);
    border-radius: 999px;
    background: var(--surface);
    color: var(--fg-2);
    font: inherit;
    font-size: 11px;
    cursor: pointer;
  }
  .device-chip:hover {
    border-color: var(--line-strong);
    color: var(--fg);
  }
  .device-chip.offline .meta {
    color: var(--warning);
  }
  .who {
    font-weight: 500;
  }
  .meta {
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .link {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--fg-2);
    font: inherit;
    font-size: 11.5px;
    font-weight: 500;
    cursor: pointer;
  }
  .link:hover {
    color: var(--fg);
  }
  .link svg {
    width: 13px;
    height: 13px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .open-web {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    flex: none;
    height: 24px;
    padding: 0 7px;
    border: 0;
    border-radius: 7px;
    background: transparent;
    color: var(--accent);
    font: inherit;
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
    transition:
      background var(--dur-color) var(--ease),
      color var(--dur-color) var(--ease);
  }
  .open-web:hover {
    background: var(--accent-soft);
    color: var(--accent);
  }
  .open-web svg {
    width: 12px;
    height: 12px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
