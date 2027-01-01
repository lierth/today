import type { ComponentType } from 'react';
import {
  Apple,
  Bike,
  BookOpen,
  Brain,
  Briefcase,
  Cake,
  Calendar,
  Clock,
  Code2,
  Coffee,
  Compass,
  CreditCard,
  Droplets,
  Dumbbell,
  Flag,
  Flame,
  Footprints,
  Gift,
  GraduationCap,
  Heart,
  HeartPulse,
  Home,
  Leaf,
  Moon,
  Music,
  PenTool,
  Plane,
  Sparkles,
  Star,
  Sun,
  Target,
  Trophy,
} from 'lucide-react';

import { dateLocaleTag } from '@today/shared';
import { getCurrentLocale, translate } from './i18n';

export interface IconChoice {
  id: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
}

export const DAY_ICONS: IconChoice[] = [
  { id: 'calendar', get label() { return translate('icon.calendar'); }, icon: Calendar },
  { id: 'cake', get label() { return translate('icon.cake'); }, icon: Cake },
  { id: 'heart', get label() { return translate('icon.heart'); }, icon: Heart },
  { id: 'plane', get label() { return translate('icon.plane'); }, icon: Plane },
  { id: 'graduation', get label() { return translate('icon.graduation'); }, icon: GraduationCap },
  { id: 'credit-card', get label() { return translate('icon.credit-card'); }, icon: CreditCard },
  { id: 'gift', get label() { return translate('icon.gift'); }, icon: Gift },
  { id: 'sparkles', get label() { return translate('icon.sparkles'); }, icon: Sparkles },
  { id: 'star', get label() { return translate('icon.star'); }, icon: Star },
  { id: 'trophy', get label() { return translate('icon.trophy'); }, icon: Trophy },
  { id: 'compass', get label() { return translate('icon.compass'); }, icon: Compass },
  { id: 'home', get label() { return translate('icon.home'); }, icon: Home },
  { id: 'briefcase', get label() { return translate('icon.briefcase'); }, icon: Briefcase },
  { id: 'sun', get label() { return translate('icon.sun'); }, icon: Sun },
  { id: 'music', get label() { return translate('icon.music'); }, icon: Music },
  { id: 'flag', get label() { return translate('icon.flag'); }, icon: Flag },
];

export const HABIT_ICONS: IconChoice[] = [
  { id: 'flame', get label() { return translate('icon.flame'); }, icon: Flame },
  { id: 'dumbbell', get label() { return translate('icon.dumbbell'); }, icon: Dumbbell },
  { id: 'footprints', get label() { return translate('icon.footprints'); }, icon: Footprints },
  { id: 'book', get label() { return translate('icon.book'); }, icon: BookOpen },
  { id: 'droplets', get label() { return translate('icon.droplets'); }, icon: Droplets },
  { id: 'brain', get label() { return translate('icon.brain'); }, icon: Brain },
  { id: 'clock', get label() { return translate('icon.clock'); }, icon: Clock },
  { id: 'moon', get label() { return translate('icon.moon'); }, icon: Moon },
  { id: 'heart-pulse', get label() { return translate('icon.heart-pulse'); }, icon: HeartPulse },
  { id: 'bike', get label() { return translate('icon.bike'); }, icon: Bike },
  { id: 'pen', get label() { return translate('icon.pen'); }, icon: PenTool },
  { id: 'code', get label() { return translate('icon.code'); }, icon: Code2 },
  { id: 'coffee', get label() { return translate('icon.coffee'); }, icon: Coffee },
  { id: 'apple', get label() { return translate('icon.apple'); }, icon: Apple },
  { id: 'target', get label() { return translate('icon.target'); }, icon: Target },
  { id: 'leaf', get label() { return translate('icon.leaf'); }, icon: Leaf },
];

const ALL_ICONS: Record<string, ComponentType<{ className?: string }>> = Object.fromEntries(
  [...DAY_ICONS, ...HABIT_ICONS].map((c) => [c.id, c.icon]),
);

export function getLucideIcon(id?: string): ComponentType<{ className?: string }> {
  return (id && ALL_ICONS[id]) || Calendar;
}

export const SUBPROJECT_COLORS = [
  '#3b5bdb',
  '#e67700',
  '#2f9e44',
  '#0c8599',
  '#c2255c',
  '#7048e8',
  '#d9480f',
  '#5c7cfa',
];

export function formatMetric(v: number): string {
  if (!Number.isFinite(v)) return '0';
  const loc = dateLocaleTag(getCurrentLocale());
  if (Math.abs(v - Math.round(v)) < 0.005) {
    return Math.round(v).toLocaleString(loc);
  }
  return Number(v.toFixed(2)).toLocaleString(loc);
}

export function formatElapsed(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
}
