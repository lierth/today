import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CalendarDays } from 'lucide-react';
import { GlobalTimeline } from '@/components/GlobalTimeline';
import { SegmentedTabs } from '@/components/SegmentedTabs';
import { PageHeader } from '@/components/ui/page-header';
import { useItemDialog } from '@/lib/itemDialog';
import { useI18n } from '@/lib/i18n';
import { isoDate } from '@/lib/schedule';
import CalendarPage from './CalendarPage';
import UpcomingPage from './UpcomingPage';
import MatrixPage from './MatrixPage';

export type PlanView = 'timeline' | 'calendar' | 'upcoming' | 'matrix';

const PLAN_VIEW_STORAGE_KEY = 'today-plan-view';
const VALID_PLAN_VIEWS = new Set<PlanView>(['timeline', 'calendar', 'upcoming', 'matrix']);

function readSavedPlanView(fallback: PlanView): PlanView {
  try {
    const raw = window.sessionStorage.getItem(PLAN_VIEW_STORAGE_KEY);
    if (raw && VALID_PLAN_VIEWS.has(raw as PlanView)) return raw as PlanView;
  } catch {
    // Ignore storage access errors.
  }
  return fallback;
}

export function PlanPage({ defaultView }: { defaultView?: PlanView } = {}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { openItem } = useItemDialog();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryView = searchParams.get('view') as PlanView | null;
  const queryDate = searchParams.get('date') || undefined;

  const [view, setViewState] = useState<PlanView>(() => {
    if (queryView && VALID_PLAN_VIEWS.has(queryView)) return queryView;
    if (defaultView && VALID_PLAN_VIEWS.has(defaultView)) return defaultView;
    return readSavedPlanView('timeline');
  });

  useEffect(() => {
    if (queryView && VALID_PLAN_VIEWS.has(queryView)) {
      setViewState(queryView);
      return;
    }
    if (defaultView && VALID_PLAN_VIEWS.has(defaultView)) {
      setViewState(defaultView);
    }
  }, [queryView, defaultView]);

  const setView = (next: PlanView) => {
    setViewState(next);
    try {
      window.sessionStorage.setItem(PLAN_VIEW_STORAGE_KEY, next);
    } catch {
      // Ignore storage access errors.
    }
    if (searchParams.has('view') || (next !== 'calendar' && searchParams.has('date'))) {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('view');
      if (next !== 'calendar') nextParams.delete('date');
      setSearchParams(nextParams, { replace: true });
    }
    if (next !== 'timeline') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  };

  const todayKey = isoDate(new Date());

  return (
    <div className="-mt-[10px] flex flex-col gap-3.5 [--plan-bar-h:48px] md:-mt-[calc(22px-min(12px,var(--mygo-titlebar-height,0px)))] md:[--plan-bar-h:60px]">
      <PageHeader
        title={t('nav.plan')}
        icon={<CalendarDays className="size-5" />}
        className="sticky top-[var(--mobile-top-offset)] z-[var(--z-sticky)] -mx-1 h-[48px] flex-nowrap bg-[var(--bg)] px-1 py-1.5 md:top-[var(--desktop-top-offset)] md:h-[60px] md:pt-3 md:pb-2.5"
        actions={
          <SegmentedTabs<PlanView>
            ariaLabel={t('plan.viewAria')}
            value={view}
            onChange={setView}
            fullWidth
            className="w-full md:w-auto"
            options={[
              { value: 'timeline', label: t('plan.tabTimeline') },
              { value: 'calendar', label: t('plan.tabCalendar') },
              { value: 'upcoming', label: t('plan.tabUpcoming') },
              { value: 'matrix', label: t('plan.tabMatrix') },
            ]}
          />
        }
      />

      <div key={view} className="panel-stage min-w-0">
        {view === 'timeline' ? (
          <GlobalTimeline
            todayKey={todayKey}
            onOpenTask={(itemId) => openItem(itemId)}
            onOpenDate={(date) => {
              setViewState('calendar');
              try {
                window.sessionStorage.setItem(PLAN_VIEW_STORAGE_KEY, 'calendar');
              } catch {
                // Ignore storage access errors.
              }
              setSearchParams({ view: 'calendar', date }, { replace: true });
              window.scrollTo({ top: 0, behavior: 'auto' });
            }}
            onOpenDays={() => navigate('/days')}
            onOpenSubscriptions={() => navigate('/days?tab=subscriptions')}
          />
        ) : view === 'calendar' ? (
          <CalendarPage embedded initialDate={queryDate} />
        ) : view === 'upcoming' ? (
          <UpcomingPage embedded />
        ) : (
          <MatrixPage embedded />
        )}
      </div>
    </div>
  );
}

export default PlanPage;
