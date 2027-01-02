import { useState } from 'react';
import {
  Ban,
  Check,
  Copy,
  KeyRound,
  Link2,
  Plus,
  RotateCcw,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import type { AdminUser, InviteRecord } from '@today/shared';
import { api, formatUserError } from '@/lib/api';
import { keys, useAdminInvites, useAdminUsers } from '@/lib/queries';
import { Panel } from '@/components/ui/panel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { CardListSkeleton } from '@/components/ui/skeleton';
import { useConfirm } from '@/components/Confirm';
import { translate, useI18n } from '@/lib/i18n';

function formatShortTime(raw?: string): string {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function inviteStatus(inv: InviteRecord): {
  label: string;
  variant: 'success' | 'subtle';
} {
  if (inv.revoked_at) return { label: translate('users.inviteRevoked'), variant: 'subtle' };
  if (inv.max_uses > 0 && inv.used_count >= inv.max_uses) {
    return { label: translate('users.inviteExhausted'), variant: 'subtle' };
  }
  if (inv.expires_at) {
    const exp = new Date(inv.expires_at);
    if (!Number.isNaN(exp.getTime()) && exp.getTime() <= Date.now()) {
      return { label: translate('users.inviteExpired'), variant: 'subtle' };
    }
  }
  if (inv.active) return { label: translate('users.inviteActive'), variant: 'success' };
  return { label: translate('users.inviteInactive'), variant: 'subtle' };
}

function fullRegisterUrl(inv: InviteRecord): string {
  if (inv.register_url && /^https?:\/\//i.test(inv.register_url)) {
    return inv.register_url;
  }
  const path = inv.register_url || `/register?code=${encodeURIComponent(inv.code)}`;
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}${path.startsWith('/') ? '' : '/'}${path}`;
  }
  return path;
}

export function AdminUsersPanel({ currentUserId }: { currentUserId?: string }) {
  const client = useQueryClient();
  const confirm = useConfirm();
  const { t } = useI18n();
  const invitesQuery = useAdminInvites(true);
  const usersQuery = useAdminUsers(true);

  const [note, setNote] = useState('');
  const [maxUses, setMaxUses] = useState('1');
  const [expiresDays, setExpiresDays] = useState('7');
  const [creating, setCreating] = useState(false);
  const [copiedId, setCopiedId] = useState('');
  const [busyId, setBusyId] = useState('');
  const [resetBanner, setResetBanner] = useState<{
    username: string;
    password: string;
  } | null>(null);

  const invites = invitesQuery.data?.invites ?? [];
  const users = usersQuery.data?.users ?? [];

  async function copyText(key: string, text: string, okMsg: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      toast.success(okMsg);
      window.setTimeout(() => setCopiedId((cur) => (cur === key ? '' : cur)), 1600);
    } catch {
      toast.error(t('common.copyFailed'));
    }
  }

  async function handleCreateInvite(e: React.FormEvent) {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    try {
      const res = await api.adminCreateInvite({
        note: note.trim(),
        max_uses: Number(maxUses),
        expires_in_days: Number(expiresDays),
      });
      setNote('');
      await client.invalidateQueries({ queryKey: keys.adminInvites });
      const url = fullRegisterUrl(res.invite);
      try {
        await navigator.clipboard.writeText(url);
        setCopiedId(res.invite.id);
        toast.success(t('users.inviteCreatedCopied'));
        window.setTimeout(() => setCopiedId((cur) => (cur === res.invite.id ? '' : cur)), 1800);
      } catch {
        toast.success(t('users.inviteCreatedCode', { code: res.invite.code }));
      }
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setCreating(false);
    }
  }

  async function handleRevokeInvite(inv: InviteRecord) {
    const ok = await confirm(
      t('users.revokeTitle'),
      t('users.revokeDesc', { code: inv.code }),
      true,
    );
    if (!ok) return;
    setBusyId(inv.id);
    try {
      await api.adminRevokeInvite(inv.id);
      await client.invalidateQueries({ queryKey: keys.adminInvites });
      toast.success(t('users.revokedToast'));
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setBusyId('');
    }
  }

  async function handleToggleDisabled(u: AdminUser) {
    const nextDisabled = !u.disabled;
    if (nextDisabled) {
      const ok = await confirm(
        t('users.disableTitle', { username: u.username }),
        t('users.disableDesc'),
        true,
      );
      if (!ok) return;
    }
    setBusyId(u.id);
    try {
      await api.adminUpdateUser(u.id, { disabled: nextDisabled });
      await client.invalidateQueries({ queryKey: keys.adminUsers });
      toast.success(
        nextDisabled
          ? t('users.disabledToast', { username: u.username })
          : t('users.enabledToast', { username: u.username }),
      );
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setBusyId('');
    }
  }

  async function handleResetPassword(u: AdminUser) {
    const ok = await confirm(
      t('users.resetPwTitle', { username: u.username }),
      t('users.resetPwDesc'),
      true,
    );
    if (!ok) return;
    setBusyId(u.id);
    try {
      const res = await api.adminUpdateUser(u.id, { reset_password: true });
      if (res.password) {
        setResetBanner({ username: u.username, password: res.password });
        try {
          await navigator.clipboard.writeText(res.password);
          toast.success(t('users.resetPwCopied', { username: u.username }));
        } catch {
          toast.success(t('users.resetPwDone', { username: u.username }));
        }
      }
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setBusyId('');
    }
  }

  async function handleDeleteUser(u: AdminUser) {
    const ok = await confirm(
      t('users.deleteTitle', { username: u.username }),
      t('users.deleteDesc'),
      true,
    );
    if (!ok) return;
    setBusyId(u.id);
    try {
      await api.adminDeleteUser(u.id);
      await client.invalidateQueries({ queryKey: keys.adminUsers });
      if (resetBanner?.username === u.username) setResetBanner(null);
      toast.success(t('users.deletedToast', { username: u.username }));
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setBusyId('');
    }
  }

  return (
    <>
      <section id="invites" className="space-y-2">
        <h2 className="section-title flex items-center gap-2 px-1">
          <Link2 className="size-3.5" />
          {t('users.invitesHeading')}
        </h2>
        <Panel className="divide-y divide-[var(--line-2)]">
          <form
            onSubmit={handleCreateInvite}
            className="flex flex-col gap-2 px-3.5 py-2.5 sm:flex-row sm:items-center"
          >
            <Input
              aria-label={t('users.noteAria')}
              placeholder={t('users.notePlaceholder')}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="h-8 w-full sm:min-w-[160px] sm:flex-1 md:h-8"
            />
            <div className="grid grid-cols-[1fr_1fr_auto] items-center gap-2 sm:flex sm:shrink-0 sm:items-center">
              <Select value={maxUses} onValueChange={setMaxUses}>
                <SelectTrigger aria-label={t('users.maxUsesAria')} className="h-8 w-full sm:w-auto sm:min-w-[104px] whitespace-nowrap md:h-8">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">{t('users.usesCount', { count: 1 })}</SelectItem>
                  <SelectItem value="5">{t('users.usesCount', { count: 5 })}</SelectItem>
                  <SelectItem value="10">{t('users.usesCount', { count: 10 })}</SelectItem>
                  <SelectItem value="0">{t('users.usesUnlimited')}</SelectItem>
                </SelectContent>
              </Select>
              <Select value={expiresDays} onValueChange={setExpiresDays}>
                <SelectTrigger aria-label={t('users.ttlAria')} className="h-8 w-full sm:w-auto sm:min-w-[116px] whitespace-nowrap md:h-8">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">{t('users.daysCount', { count: 1 })}</SelectItem>
                  <SelectItem value="7">{t('users.daysCount', { count: 7 })}</SelectItem>
                  <SelectItem value="30">{t('users.daysCount', { count: 30 })}</SelectItem>
                  <SelectItem value="0">{t('users.neverExpires')}</SelectItem>
                </SelectContent>
              </Select>
              <Button
                type="submit"
                size="sm"
                className="h-8 shrink-0 whitespace-nowrap md:h-8"
                disabled={creating}
              >
                <Plus className="size-3.5" />
                {creating ? t('common.generating') : t('users.createInvite')}
              </Button>
            </div>
          </form>

          {invitesQuery.isPending && !invitesQuery.data ? (
            <div className="p-3.5">
              <CardListSkeleton rows={2} />
            </div>
          ) : invites.length === 0 ? (
            <p className="px-3.5 py-5 text-center text-[12.5px] text-[var(--muted)]">
              {t('users.emptyInvites')}
            </p>
          ) : (
            invites.map((inv) => {
              const st = inviteStatus(inv);
              const url = fullRegisterUrl(inv);
              const usageLabel = `${inv.used_count}/${inv.max_uses === 0 ? '∞' : inv.max_uses}`;
              return (
                <div
                  key={inv.id}
                  className="flex flex-col gap-2 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-[13px] font-semibold tracking-wider text-[var(--fg)]">
                        {inv.code}
                      </span>
                      <Badge variant={st.variant}>{st.label}</Badge>
                      <span className="text-[11.5px] tabular-nums text-[var(--muted)]">
                        {t('users.usedCount', { usage: usageLabel })}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--muted)]">
                      {inv.note && <span className="truncate text-[var(--fg-2)]">{inv.note}</span>}
                      {inv.expires_at ? (
                        <span className="tabular-nums">
                          {t('users.expiresAt', { time: formatShortTime(inv.expires_at) })}
                        </span>
                      ) : (
                        <span>{t('users.longTerm')}</span>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 px-2.5 text-[12px] md:h-7"
                      onClick={() => void copyText(inv.id, url, t('users.copiedLinkToast'))}
                    >
                      {copiedId === inv.id ? (
                        <Check className="size-3.5 text-[var(--accent)]" />
                      ) : (
                        <Copy className="size-3.5" />
                      )}
                      {copiedId === inv.id ? t('common.copied') : t('users.copyLink')}
                    </Button>
                    {inv.active && (
                      <Button
                        type="button"
                        size="sm"
                        variant="destructiveOutline"
                        className="h-7 px-2.5 text-[12px] md:h-7"
                        disabled={busyId === inv.id}
                        onClick={() => void handleRevokeInvite(inv)}
                      >
                        <RotateCcw className="size-3" />
                        {t('users.revoke')}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </Panel>
      </section>

      <section id="users" className="space-y-2">
        <h2 className="section-title flex items-center gap-2 px-1">
          <Users className="size-3.5" />
          {t('users.membersHeading')}
          {users.length > 0 && (
            <span className="font-mono text-[11px] font-normal tabular-nums text-[var(--muted)]">
              {users.length}
            </span>
          )}
        </h2>
        <Panel className="divide-y divide-[var(--line-2)]">
          {resetBanner && (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--accent-soft)] px-3.5 py-2.5 text-[12.5px]">
              <div className="flex flex-wrap items-center gap-2">
                <KeyRound className="size-3.5 text-[var(--accent)]" />
                <span className="text-[var(--fg)]">
                  {t('users.newPwBanner', { username: resetBanner.username })}
                </span>
                <code className="rounded-[4px] bg-[var(--surface)] px-2 py-0.5 font-mono text-[12.5px] font-semibold text-[var(--fg)]">
                  {resetBanner.password}
                </code>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-[12px] md:h-7"
                  onClick={() =>
                    void copyText('reset-pw', resetBanner.password, t('users.copiedPwToast'))
                  }
                >
                  {copiedId === 'reset-pw' ? (
                    <Check className="size-3 text-[var(--accent)]" />
                  ) : (
                    <Copy className="size-3" />
                  )}
                  {t('common.copy')}
                </Button>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t('users.dismissPwAria')}
                  className="size-7"
                  onClick={() => setResetBanner(null)}
                >
                  <X className="size-3.5" />
                </Button>
              </div>
            </div>
          )}

          {usersQuery.isPending && !usersQuery.data ? (
            <div className="p-3.5">
              <CardListSkeleton rows={2} />
            </div>
          ) : (
            users.map((u) => {
              const isProtected = u.id === 'owner' || u.id === currentUserId;
              return (
                <div
                  key={u.id}
                  className="flex flex-col gap-2 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-[13px] font-medium text-[var(--fg)]">
                        {u.display_name || u.username}
                      </span>
                      <span className="font-mono text-[11.5px] text-[var(--muted)]">
                        @{u.username}
                      </span>
                      <Badge variant={u.role === 'admin' ? 'accent' : 'subtle'}>
                        {u.role === 'admin' ? t('common.admin') : t('common.member')}
                      </Badge>
                      {u.disabled && <Badge variant="destructive">{t('users.disabledBadge')}</Badge>}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11.5px] tabular-nums text-[var(--muted)]">
                      <span>{t('users.createdAt', { time: formatShortTime(u.created_at) || '—' })}</span>
                      {u.last_login_at && (
                        <span>{t('users.lastLogin', { time: formatShortTime(u.last_login_at) })}</span>
                      )}
                    </div>
                  </div>
                  {!isProtected && (
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-[12px] md:h-7"
                        disabled={busyId === u.id}
                        onClick={() => void handleResetPassword(u)}
                      >
                        <KeyRound className="size-3" />
                        {t('users.resetPw')}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-[12px] md:h-7"
                        disabled={busyId === u.id}
                        onClick={() => void handleToggleDisabled(u)}
                      >
                        {u.disabled ? (
                          <>
                            <UserCheck className="size-3" />
                            {t('users.enable')}
                          </>
                        ) : (
                          <>
                            <Ban className="size-3" />
                            {t('users.disable')}
                          </>
                        )}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="destructiveOutline"
                        className="h-7 px-2 text-[12px] md:h-7"
                        disabled={busyId === u.id}
                        onClick={() => void handleDeleteUser(u)}
                      >
                        <Trash2 className="size-3" />
                        {t('common.delete')}
                      </Button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </Panel>
      </section>
    </>
  );
}
