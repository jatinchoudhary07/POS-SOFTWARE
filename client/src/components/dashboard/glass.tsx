import type { LucideIcon } from 'lucide-react';
import { useId } from 'react';
import { cx } from '../../lib/cx';
import { formatPaise } from '../../lib/money';
import { useCountUp } from './useCountUp';

/** Small caps label above a figure. */
export const OVERLINE = 'text-[11px] font-semibold tracking-[0.08em] text-slate-500 uppercase';

/** The soft colour wash the frosted panels sit on. Put it first inside a `relative overflow-hidden` box. */
export function Backdrop() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden bg-linear-to-br from-[#f7e8da] via-[#fbf4ec] to-[#dcefe9]">
      <span className="absolute -top-28 -left-24 h-96 w-96 animate-float rounded-full bg-orange-300/45 blur-3xl" />
      <span className="absolute top-1/4 -right-28 h-[28rem] w-[28rem] animate-float rounded-full bg-teal-200/55 blur-3xl [animation-delay:-3s]" />
      <span className="absolute -bottom-32 left-1/3 h-96 w-96 animate-float rounded-full bg-rose-200/40 blur-3xl [animation-delay:-5s]" />
    </div>
  );
}

/** Pill-shaped segmented control: one choice lifted on a white thumb. */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  size = 'md',
  tabs = false,
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; icon?: LucideIcon }[];
  label: string;
  size?: 'sm' | 'md';
  /** Marks the control up as a tab list (it switches the view below) instead of a set of toggle buttons. */
  tabs?: boolean;
  className?: string;
}) {
  return (
    <div
      role={tabs ? 'tablist' : 'group'}
      aria-label={label}
      className={cx('no-scrollbar inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-full bg-slate-900/[0.06] p-1', className)}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            {...(tabs ? { role: 'tab', 'aria-selected': on } : { 'aria-pressed': on })}
            onClick={() => onChange(o.value)}
            className={cx(
              'inline-flex shrink-0 items-center gap-1.5 rounded-full font-semibold whitespace-nowrap transition-all duration-200 active:scale-[0.97]',
              size === 'sm' ? 'h-7 px-3 text-xs' : 'h-9 px-4 text-[13px]',
              on ? 'bg-white text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.12),0_6px_14px_-6px_rgba(15,23,42,0.25)]' : 'text-slate-600 hover:text-slate-900',
            )}
          >
            {o.icon && <o.icon size={size === 'sm' ? 13 : 15} aria-hidden />}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Rounded icon badge with a soft tint, e.g. tint="bg-emerald-500/12 text-emerald-600". */
export function IconTile({ icon: Icon, tint, size = 'md' }: { icon: LucideIcon; tint: string; size?: 'md' | 'lg' }) {
  return (
    <span className={cx('flex shrink-0 items-center justify-center', size === 'lg' ? 'h-12 w-12 rounded-[18px]' : 'h-10 w-10 rounded-[14px]', tint)}>
      <Icon size={size === 'lg' ? 22 : 18} aria-hidden />
    </span>
  );
}

/** An amount that counts up to its value. */
export function Money({ paise, hidden }: { paise: number; hidden?: boolean }) {
  const v = useCountUp(paise, 900);
  return <span className="tabular-nums">{hidden ? '₹ ••••' : formatPaise(Math.round(v))}</span>;
}

/** A whole number that counts up to its value. */
export function Count({ value }: { value: number }) {
  const v = useCountUp(value, 800);
  return <span className="tabular-nums">{Math.round(v).toLocaleString()}</span>;
}

/** Smooth area line with no axes: the shape of a series at a glance. */
export function Spark({ values, color = '#f97316', className }: { values: number[]; color?: string; className?: string }) {
  const id = useId();
  if (values.length < 2) return null;
  const max = Math.max(...values, 1);
  const pts = values.map((v, i) => [(i / (values.length - 1)) * 100, 37 - (v / max) * 33] as const);
  const line = pts.reduce((d, [x, y], i) => {
    if (i === 0) return `M${x},${y}`;
    const mid = (pts[i - 1][0] + x) / 2;
    return `${d} C${mid},${pts[i - 1][1]} ${mid},${y} ${x},${y}`;
  }, '');
  return (
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" className={className} aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.3" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L100,40 L0,40 Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
