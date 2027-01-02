import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { api, formatUserError } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { Select, SelectContent, SelectTrigger, SelectValue, SelectItem } from './ui/select';
import { Button } from './ui/button';
import { InlineAlert } from './ui/inline-alert';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from './ui/dialog';
import { Input } from './ui/input';

export function CategoryPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (id: string) => void;
}) {
  const { t } = useI18n();
  const categories = useQuery({ queryKey: ['categories'], queryFn: api.categories });
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function create() {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const category = await api.saveCategory('', name);
      await client.invalidateQueries({ queryKey: ['categories'] });
      onChange(category.id);
      setOpen(false);
      setName('');
    } catch (e) {
      setError(formatUserError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="flex items-center gap-2">
        <Select value={value || 'none'} onValueChange={(v) => onChange(v === 'none' ? '' : v)}>
          <SelectTrigger aria-label={t('category.label')} className="flex-1">
            <SelectValue placeholder={t('common.uncategorized')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">{t('common.uncategorized')}</SelectItem>
            {(categories.data ?? []).map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          size="icon-sm"
          variant="ghost"
          type="button"
          aria-label={t('category.create')}
          onClick={() => setOpen(true)}
        >
          <Plus className="size-4" />
        </Button>
      </div>
      {categories.error && (
        <InlineAlert variant="inline">{formatUserError(categories.error)}</InlineAlert>
      )}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!busy) setOpen(next);
        }}
      >
        <DialogContent className="max-w-[360px]">
          <DialogHeader>
            <DialogTitle>{t('category.create')}</DialogTitle>
            <DialogDescription className="sr-only">{t('category.createDesc')}</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void create();
            }}
            className="space-y-4"
          >
            <Input
              aria-label={t('category.nameAria')}
              placeholder={t('category.nameAria')}
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={30}
            />
            {error && <InlineAlert variant="inline">{error}</InlineAlert>}
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => setOpen(false)}
              >
                {t('common.cancel')}
              </Button>
              <Button disabled={busy || !name.trim()}>
                {busy ? t('common.creating') : t('common.create')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
