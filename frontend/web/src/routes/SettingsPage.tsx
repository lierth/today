import { useState } from 'react';
import { KeyRound, LogOut } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { useLogoutAll } from '@/lib/queries';
import { Panel } from '@/components/ui/panel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useTheme, type ThemeChoice } from '@/lib/theme';

// The web settings page is deliberately thin: the Mac app owns devices,
// backups, firmware and the tray. What a browser needs is the account — the
// password, the session, and the appearance — so that is all this page is.
export default function SettingsPage() {
  const { theme, save } = useTheme();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);

  async function changePassword(event: React.FormEvent) {
    event.preventDefault();
    if (next !== again) {
      toast.error('两次输入的新口令不一样');
      return;
    }
    setBusy(true);
    try {
      await api.setPassword(current, next);
      setCurrent('');
      setNext('');
      setAgain('');
      toast.success('口令已改，其它设备需要重新登录');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const logoutAll = useLogoutAll();
  const themes: { value: ThemeChoice; label: string }[] = [
    { value: 'system', label: '跟随系统' },
    { value: 'light', label: '浅色' },
    { value: 'dark', label: '深色' },
  ];

  return (
    <div className="space-y-4">
      <h1 className="page-title">设置</h1>
      <Panel className="flex min-h-12 flex-wrap items-center justify-between gap-2 px-3.5 py-2">
        <h2 className="font-medium">外观</h2>
        <div className="flex gap-0.5" role="radiogroup" aria-label="主题">
          {themes.map(({ value, label }) => (
            <label key={value} className="relative">
              <input
                type="radio"
                name="theme"
                value={value}
                checked={theme === value}
                className="peer sr-only"
                onChange={() => void save(value)}
              />
              <span className="segment max-md:min-h-9 peer-focus-visible:ring-2 peer-focus-visible:ring-ring">
                {label}
              </span>
            </label>
          ))}
        </div>
      </Panel>
      <section id="security" className="space-y-2">
        <h2 className="section-title flex items-center gap-2 px-1">
          <KeyRound className="size-3.5" />
          账号安全
        </h2>
        <Panel>
          <form onSubmit={changePassword} className="divide-y divide-[var(--line-2)]">
            <label className="grid min-h-12 items-center gap-1 px-3.5 py-2 sm:grid-cols-[1fr_minmax(220px,55%)] sm:gap-3">
              <span className="text-[12.5px] text-secondary-foreground">现在的口令</span>
              <Input
                type="password"
                value={current}
                autoComplete="current-password"
                onChange={(e) => setCurrent(e.target.value)}
                required
              />
            </label>
            <label className="grid min-h-12 items-center gap-1 px-3.5 py-2 sm:grid-cols-[1fr_minmax(220px,55%)] sm:gap-3">
              <span className="text-[12.5px] text-secondary-foreground">新口令（至少 8 位）</span>
              <Input
                type="password"
                value={next}
                autoComplete="new-password"
                minLength={8}
                onChange={(e) => setNext(e.target.value)}
                required
              />
            </label>
            <label className="grid min-h-12 items-center gap-1 px-3.5 py-2 sm:grid-cols-[1fr_minmax(220px,55%)] sm:gap-3">
              <span className="text-[12.5px] text-secondary-foreground">再输一次</span>
              <Input
                type="password"
                value={again}
                autoComplete="new-password"
                onChange={(e) => setAgain(e.target.value)}
                required
              />
            </label>
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-3">
              <Button type="button" variant="destructive" size="sm" onClick={logoutAll}>
                <LogOut className="size-3.5" /> 登出所有设备
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? '正在修改…' : '修改口令'}
              </Button>
            </div>
          </form>
        </Panel>
      </section>
      <p className="px-1 text-[11.5px] text-ctl-fg">
        设备、备份和固件可在 Mac 菜单栏的 today 设置中管理。
      </p>
    </div>
  );
}
