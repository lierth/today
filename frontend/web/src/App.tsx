import { lazy, Suspense } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import {
  CalendarDays,
  History,
  LayoutList,
  LogOut,
  Moon,
  Plus,
  Search,
  Settings2,
  Sun,
  SunMoon,
  Tags,
  Trash2,
  Settings,
} from 'lucide-react';
import { TooltipProvider } from './components/Hint';
import { Snail } from './components/Snail';
import { useTheme, type ThemeChoice } from './lib/theme';
import { useItemDialog } from './lib/itemDialog';
import { useLogoutAll } from './lib/queries';
import { cn } from './lib/utils';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { CreateItemDialog } from './components/CreateItemDialog';

const ItemDrawer = lazy(() =>
  import('./components/ItemDrawer').then((m) => ({ default: m.ItemDrawer })),
);
const CommandPalette = lazy(() =>
  import('./components/CommandPalette').then((m) => ({ default: m.CommandPalette })),
);

const NAV = [
  { to: '/', label: '今日', icon: LayoutList },
  { to: '/upcoming', label: '即将到来', icon: CalendarDays },
  { to: '/history', label: '历史', icon: History },
  { to: '/search', label: '搜索', icon: Search },
];
const MANAGE = [
  { to: '/categories', label: '分类', icon: Tags },
  { to: '/trash', label: '回收站', icon: Trash2 },
];

export function App() {
  const { itemId, adding, setAdding, closeItem } = useItemDialog();

  return (
    <TooltipProvider delayDuration={400}>
      <div className="mx-auto min-h-dvh max-w-[960px] px-4 md:px-8">
        <header className="flex items-center justify-between gap-2 py-3 md:grid md:grid-cols-[1fr_auto_1fr] md:py-5">
          <NavLink
            to="/"
            className="flex w-fit items-center gap-1.5 rounded-md font-semibold tracking-[.01em]"
            aria-label="today 首页"
          >
            <Snail size={18} />
            today
          </NavLink>
          <nav className="main-nav" aria-label="主导航">
            {[...NAV, ...MANAGE].map(({ to, label, icon: Icon }, index) => (
              <NavLink
                key={to}
                to={to}
                end
                className={cn(
                  'segment flex-1 flex-col md:flex-none md:flex-row',
                  index >= NAV.length && 'max-md:hidden',
                )}
              >
                <Icon className="size-[18px] md:size-3.5 md:max-lg:hidden" />
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="flex items-center justify-end gap-2">
            <Button onClick={() => setAdding(true)} className="gap-1.5" aria-label="添加事项">
              <Plus className="size-4" />
              添加事项
            </Button>
            <AccountMenu />
          </div>
        </header>
        <main className="mx-auto max-w-[760px] pt-3 pb-[calc(5rem+env(safe-area-inset-bottom))] md:py-7">
          <Outlet />
        </main>
        <CreateItemDialog open={adding} onOpenChange={setAdding} />
        <Suspense fallback={null}>
          {itemId && <ItemDrawer key={itemId} id={itemId} onClose={closeItem} />}
          <CommandPalette />
        </Suspense>
      </div>
    </TooltipProvider>
  );
}

function AccountMenu() {
  const { theme, save } = useTheme();
  const logoutAll = useLogoutAll();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="账号与主题" title="设置">
          <Settings className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={8} className="w-48">
        <DropdownMenuRadioGroup
          value={theme}
          onValueChange={(value) => void save(value as ThemeChoice)}
        >
          <DropdownMenuRadioItem value="system">
            <SunMoon />
            跟随系统
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="light">
            <Sun />
            浅色
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark">
            <Moon />
            深色
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        {MANAGE.map(({ to, label, icon: Icon }) => (
          <DropdownMenuItem key={to} asChild className="md:hidden">
            <NavLink to={to}>
              <Icon />
              {label}
            </NavLink>
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem asChild>
          <NavLink to="/settings">
            <Settings2 />
            设置
          </NavLink>
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onSelect={logoutAll}>
          <LogOut />
          登出所有设备
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
