import { ArrowRight, ChevronLeft, Crown, CupSoda, Download, Layers, Package, ReceiptText, Search, ShoppingBag, X, type LucideIcon } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import type { Analytics, ReadyMadeSales } from '../../api/types';
import { cx } from '../../lib/cx';
import { formatPaise } from '../../lib/money';
import { Card, Columns, compactRupees, Delta, Split } from './charts';
import { hourLabel, hourWindow, shortDate } from './dates';
import { IconTile, Money, OVERLINE, Segmented } from './glass';

/** One colour per ready-made type (menu category), in the order the server ranks them. */
const TYPE_COLORS = ['#f97316', '#14b8a6', '#8b5cf6', '#0284c7', '#f43f5e', '#f59e0b', '#10b981', '#64748b'];
const typeColor = (i: number) => TYPE_COLORS[i % TYPE_COLORS.length];

const MASK = '₹ ••••';
const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** The warm frosted surface shared by the dashboard card and the detail screen's hero: glass with an orange glow inside. */
const WARM = 'frost relative overflow-hidden rounded-[32px]';

function Glow() {
  return (
    <>
      <span aria-hidden className="pointer-events-none absolute -top-24 -left-16 h-64 w-64 rounded-full bg-orange-300/50 blur-3xl" />
      <span aria-hidden className="pointer-events-none absolute -right-10 -bottom-28 h-64 w-64 rounded-full bg-amber-200/60 blur-3xl" />
      <CupSoda aria-hidden size={170} strokeWidth={1.25} className="pointer-events-none absolute -right-6 -bottom-10 rotate-12 text-orange-500/[0.08]" />
    </>
  );
}

/** The orange badge that marks ready-made sales wherever they show. */
function Badge({ className }: { className?: string }) {
  return (
    <span className={cx('flex h-12 w-12 shrink-0 items-center justify-center rounded-[18px] bg-linear-to-br from-orange-400 to-orange-600 text-white shadow-[0_10px_20px_-8px_rgba(234,88,12,0.7)]', className)}>
      <CupSoda size={22} aria-hidden />
    </span>
  );
}

// --- Dashboard card ----------------------------------------------------------

/**
 * Ready-made sales on the sales dashboard: the total, the best sellers and a way in to the full screen.
 * The whole card is one button.
 */
export function ReadyMadeCard({
  data,
  previousPaise,
  hidden,
  onOpen,
  className,
}: {
  data: ReadyMadeSales;
  previousPaise: number;
  hidden?: boolean;
  onOpen: () => void;
  className?: string;
}) {
  const top = data.items.slice(0, 3);
  const max = Math.max(...top.map((i) => i.revenuePaise), 1);

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label="Ready-made sales: open all ready-made sales"
      className={cx(WARM, 'frost-lift group block w-full animate-card-rise p-6 text-left active:scale-[0.99] sm:p-7', className)}
    >
      <Glow />
      <span className="relative flex flex-col gap-6 lg:flex-row lg:items-center lg:gap-10">
        {/* Total */}
        <span className="block min-w-0 lg:w-[32%]">
          <span className="flex items-center gap-3">
            <Badge className="transition-transform duration-300 group-hover:scale-105 group-hover:-rotate-6" />
            <span className="block min-w-0">
              <span className={cx(OVERLINE, 'block')}>Ready-made sales</span>
              <span className="block truncate text-[13px] text-slate-600">Cold drinks, cakes and more</span>
            </span>
          </span>
          <span className="mt-5 flex flex-wrap items-center gap-2.5">
            <span className="text-4xl leading-none font-semibold tracking-[-0.035em] text-slate-900">
              <Money paise={data.revenuePaise} hidden={hidden} />
            </span>
            {!hidden && <Delta now={data.revenuePaise} before={previousPaise} />}
          </span>
          <span className="mt-2 block text-[13px] text-slate-600">
            {data.quantity > 0
              ? `${plural(data.quantity, 'unit', 'units')} sold · ${plural(data.items.length, 'item', 'items')} · ${plural(data.orderCount, 'order', 'orders')}`
              : 'Nothing sold in this period yet'}
          </span>
        </span>

        {/* Best sellers */}
        {top.length > 0 && (
          <span className="block min-w-0 flex-1 space-y-3">
            {top.map((i) => (
              <span key={i.name} className="block">
                <span className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate font-semibold text-slate-900">{i.name}</span>
                  <span className="shrink-0 text-[13px] text-slate-600 tabular-nums">
                    {i.quantity} × · <span className="font-semibold text-slate-900">{hidden ? MASK : formatPaise(i.revenuePaise)}</span>
                  </span>
                </span>
                <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-slate-900/[0.07]">
                  <span
                    className="block h-full origin-left animate-[grow_900ms_cubic-bezier(0.16,1,0.3,1)_both] rounded-full bg-linear-to-r from-orange-500 to-amber-400"
                    style={{ width: `${Math.max(4, (i.revenuePaise / max) * 100)}%` }}
                  />
                </span>
              </span>
            ))}
          </span>
        )}

        {/* Way in: the one prominent action on the card */}
        <span className="inline-flex shrink-0 items-center gap-2 self-start rounded-full bg-slate-900 py-2 pr-2 pl-4 text-sm font-semibold text-white shadow-[0_10px_24px_-10px_rgba(15,23,42,0.7)] transition-all duration-300 group-hover:gap-3 lg:self-center">
          View all
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white/15 transition-transform duration-300 group-hover:translate-x-0.5">
            <ArrowRight size={15} aria-hidden />
          </span>
        </span>
      </span>
    </button>
  );
}

// --- Detail screen -----------------------------------------------------------

type Sort = 'revenue' | 'quantity' | 'name';
const SORTS: { value: Sort; label: string }[] = [
  { value: 'revenue', label: 'Revenue' },
  { value: 'quantity', label: 'Quantity' },
  { value: 'name', label: 'A – Z' },
];

function Tile({ icon, tint, label, value, sub, extra }: { icon: LucideIcon; tint: string; label: string; value: ReactNode; sub: string; extra?: ReactNode }) {
  return (
    <div className="frost flex min-w-0 flex-col justify-between rounded-[28px] p-5">
      <div className="flex items-start justify-between gap-2">
        <IconTile icon={icon} tint={tint} />
        {extra}
      </div>
      <div className="mt-4 min-w-0">
        <p className={OVERLINE}>{label}</p>
        <p className="mt-1 truncate text-2xl leading-tight font-semibold tracking-[-0.03em] text-slate-900 tabular-nums sm:text-[28px]">{value}</p>
        <p className="mt-1 truncate text-[13px] text-slate-600">{sub}</p>
      </div>
    </div>
  );
}

function downloadCsv(data: Analytics) {
  const cell = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const rupees = (p: number) => (p / 100).toFixed(2);
  const rm = data.readyMade;
  const lines = [
    ['Item', 'Type', 'Quantity', 'Orders', 'Average price', 'Revenue'],
    ...rm.items.map((i) => [i.name, i.category, i.quantity, i.orders, rupees(Math.round(i.revenuePaise / Math.max(1, i.quantity))), rupees(i.revenuePaise)]),
    ['Total', '', rm.quantity, rm.orderCount, '', rupees(rm.revenuePaise)],
  ];
  const blob = new Blob(['﻿' + lines.map((l) => l.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = data.from === data.to ? `ready-made-sales-${data.from}.csv` : `ready-made-sales-${data.from}-to-${data.to}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Everything about ready-made sales for the range the dashboard is showing: totals, sales by type,
 * when they sold, and every item with search, type filter and sorting.
 */
export function ReadyMadeScreen({ data, rangeLabel, hidden, onBack }: { data: Analytics; rangeLabel: string; hidden?: boolean; onBack: () => void }) {
  const rm = data.readyMade;
  const [type, setType] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('revenue');
  const [metric, setMetric] = useState<'revenue' | 'units'>('revenue');

  const money = (paise: number) => (hidden ? MASK : formatPaise(paise));
  const colorOf = useMemo(() => new Map(rm.byCategory.map((c, i) => [c.category, typeColor(i)])), [rm.byCategory]);
  // A type picked earlier may not exist in the range now on screen.
  const activeType = type !== null && colorOf.has(type) ? type : null;

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = rm.items.filter((i) => (activeType === null || i.category === activeType) && (!q || `${i.name} ${i.category}`.toLowerCase().includes(q)));
    return list.sort((a, b) =>
      sort === 'name' ? a.name.localeCompare(b.name) : sort === 'quantity' ? b.quantity - a.quantity || b.revenuePaise - a.revenuePaise : b.revenuePaise - a.revenuePaise || b.quantity - a.quantity,
    );
  }, [rm.items, activeType, query, sort]);
  const shownQty = shown.reduce((n, i) => n + i.quantity, 0);
  const shownPaise = shown.reduce((n, i) => n + i.revenuePaise, 0);
  const barMax = Math.max(...shown.map((i) => (sort === 'quantity' ? i.quantity : i.revenuePaise)), 1);

  const single = data.days === 1;
  const chart = useMemo(() => {
    const tip = (paise: number, units: number) => `${hidden ? MASK : formatPaise(paise)} · ${units} sold`;
    if (!single) return rm.byDay.map((d) => ({ label: shortDate(d.date), value: metric === 'revenue' ? d.revenuePaise : d.quantity, tip: tip(d.revenuePaise, d.quantity) }));
    const { lo, hi } = hourWindow(rm.byHour.map((h, i) => (h.count > 0 ? i : -1)).filter((i) => i >= 0));
    return rm.byHour.slice(lo, hi + 1).map((h, i) => ({
      label: hourLabel(lo + i).replace(' ', '').toLowerCase(),
      value: metric === 'revenue' ? h.totalPaise : h.count,
      tip: tip(h.totalPaise, h.count),
    }));
  }, [rm.byDay, rm.byHour, single, metric, hidden]);

  const best = rm.items.reduce<(typeof rm.items)[number] | null>((b, i) => (!b || i.quantity > b.quantity ? i : b), null);
  const orderShare = data.totals.paidCount > 0 ? Math.min(100, Math.round((rm.orderCount / data.totals.paidCount) * 100)) : 0;
  const empty = rm.quantity === 0;

  return (
    <div className="animate-enter space-y-6">
      {/* Top bar */}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          className="frost frost-lift flex h-10 shrink-0 items-center gap-1 rounded-full pr-4 pl-2.5 text-sm font-semibold text-slate-900 active:scale-95"
        >
          <ChevronLeft size={18} aria-hidden /> Sales
        </button>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-xl font-semibold tracking-[-0.02em] text-slate-900 sm:text-2xl">Ready-made sales</h2>
          <p className="truncate text-[13px] text-slate-600">{rangeLabel}</p>
        </div>
        <button
          type="button"
          disabled={empty}
          onClick={() => downloadCsv(data)}
          title="Download every ready-made item of this period as a spreadsheet (CSV)"
          className="flex h-10 shrink-0 items-center gap-2 rounded-full bg-slate-900 px-4 text-sm font-semibold text-white shadow-[0_10px_24px_-10px_rgba(15,23,42,0.7)] transition-all hover:bg-slate-800 active:scale-95 disabled:opacity-40 disabled:hover:bg-slate-900"
        >
          <Download size={15} aria-hidden /> <span className="hidden sm:inline">Download</span> CSV
        </button>
      </div>

      {/* Total + key figures */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className={cx(WARM, 'flex animate-card-rise flex-col justify-between p-6 sm:p-8 lg:col-span-5')}>
          <Glow />
          <div className="relative">
            <div className="flex items-center gap-3">
              <Badge />
              <p className={OVERLINE}>Ready-made revenue</p>
            </div>
            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              <span className="text-5xl leading-none font-semibold tracking-[-0.04em] text-slate-900 sm:text-6xl">
                <Money paise={rm.revenuePaise} hidden={hidden} />
              </span>
              {!hidden && <Delta now={rm.revenuePaise} before={data.previous.readyMadePaise} />}
            </div>
            <p className="mt-3 text-[13px] leading-relaxed text-slate-600">Item price on paid orders, before bill discount and tax. Not part of net revenue.</p>
          </div>

          {/* Share of each type */}
          {!empty && (
            <div className="relative mt-7">
              <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-slate-900/[0.07]" role="img" aria-label={rm.byCategory.map((c) => `${c.category} ${Math.round((c.revenuePaise / rm.revenuePaise) * 100)}%`).join(', ')}>
                {rm.byCategory.map((c) => (
                  <span key={c.category} className="h-full rounded-full" style={{ width: `${(c.revenuePaise / Math.max(1, rm.revenuePaise)) * 100}%`, background: colorOf.get(c.category) }} />
                ))}
              </div>
              <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-slate-600">
                {rm.byCategory.slice(0, 4).map((c) => (
                  <li key={c.category} className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full" style={{ background: colorOf.get(c.category) }} aria-hidden />
                    {c.category} {Math.round((c.revenuePaise / Math.max(1, rm.revenuePaise)) * 100)}%
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-4 sm:gap-5 lg:col-span-7">
          <Tile
            icon={Package}
            tint="bg-orange-500/12 text-orange-600"
            label="Units sold"
            value={rm.quantity.toLocaleString()}
            sub={`${plural(rm.items.length, 'item', 'items')} · ${plural(rm.byCategory.length, 'type', 'types')}`}
            extra={<Delta now={rm.quantity} before={data.previous.readyMadeQuantity} />}
          />
          <Tile
            icon={ReceiptText}
            tint="bg-sky-500/12 text-sky-600"
            label="Orders with ready-made"
            value={rm.orderCount.toLocaleString()}
            sub={data.totals.paidCount > 0 ? `${orderShare}% of ${plural(data.totals.paidCount, 'paid order', 'paid orders')}` : 'No paid orders yet'}
          />
          <Tile
            icon={ShoppingBag}
            tint="bg-emerald-500/12 text-emerald-600"
            label="Average per order"
            value={rm.orderCount > 0 ? money(Math.round(rm.revenuePaise / rm.orderCount)) : '—'}
            sub={rm.orderCount > 0 ? `${(rm.quantity / rm.orderCount).toFixed(1)} units per order` : 'No ready-made orders yet'}
          />
          <Tile
            icon={Crown}
            tint="bg-amber-500/15 text-amber-600"
            label="Best seller"
            value={<span className="text-lg tracking-tight">{best?.name ?? '—'}</span>}
            sub={best ? `${best.quantity} sold · ${money(best.revenuePaise)}` : 'Nothing sold yet'}
          />
        </div>
      </div>

      {empty ? (
        <div className="frost rounded-[32px] px-6 py-16 text-center">
          <Badge className="mx-auto" />
          <p className="mt-5 text-lg font-semibold tracking-tight text-slate-900">No ready-made sales in this period</p>
          <p className="mx-auto mt-1.5 max-w-sm text-sm leading-relaxed text-slate-600">Cold drinks, cakes and other ready-made items show here once an order with them is paid. Try another date above.</p>
        </div>
      ) : (
        <>
          {/* When they sold + where */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <Card
              className="lg:col-span-2"
              title={single ? 'Ready-made sales by hour' : 'Ready-made sales by day'}
              subtitle="All types together, at the time the order was paid"
              action={
                <Segmented
                  size="sm"
                  label="Chart shows"
                  value={metric}
                  onChange={setMetric}
                  options={[
                    { value: 'revenue', label: '₹ Revenue' },
                    { value: 'units', label: '# Units' },
                  ]}
                />
              }
            >
              <Columns
                data={chart}
                format={metric === 'revenue' ? (v) => (hidden ? '' : compactRupees(v)) : (v) => String(Math.round(v))}
                labelEvery={single ? 2 : Math.max(1, Math.ceil(chart.length / 10))}
                highlightMax
                height={200}
                barColor="#f97316"
              />
            </Card>
            <Card title="Dine-in vs packing" subtitle="Where ready-made items were sold">
              {hidden ? (
                <Split
                  money={false}
                  parts={[
                    { label: 'Dine-in orders', value: rm.byType.DINE_IN.count, color: '#8b5cf6' },
                    { label: 'Packing orders', value: rm.byType.TAKEAWAY.count, color: '#f59e0b' },
                  ]}
                />
              ) : (
                <Split
                  parts={[
                    { label: 'Dine-in', value: rm.byType.DINE_IN.totalPaise, color: '#8b5cf6', count: rm.byType.DINE_IN.count },
                    { label: 'Packing', value: rm.byType.TAKEAWAY.totalPaise, color: '#f59e0b', count: rm.byType.TAKEAWAY.count },
                  ]}
                />
              )}
            </Card>
          </div>

          {/* Every item, by type */}
          <section aria-label="All ready-made items" className="frost rounded-[28px] p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-[17px] font-semibold tracking-tight text-slate-900">All ready-made items</h3>
                <p className="mt-0.5 text-[13px] text-slate-600">Pick a type to see only its items</p>
              </div>
              <Segmented size="sm" label="Sort items by" value={sort} onChange={setSort} options={SORTS} />
            </div>

            {/* Types */}
            <div className="no-scrollbar -mx-5 mt-5 flex gap-3 overflow-x-auto px-5 pb-1 sm:-mx-6 sm:px-6">
              {[{ category: null as string | null, quantity: rm.quantity, revenuePaise: rm.revenuePaise }, ...rm.byCategory].map((c) => {
                const on = activeType === c.category;
                return (
                  <button
                    key={c.category ?? 'all'}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setType(c.category)}
                    className={cx(
                      'min-w-40 shrink-0 rounded-[20px] p-3.5 text-left transition-all duration-200 active:scale-[0.97]',
                      on ? 'bg-slate-900 text-white shadow-[0_14px_28px_-12px_rgba(15,23,42,0.7)]' : 'frost-inset text-slate-900 hover:bg-white',
                    )}
                  >
                    <span className="flex items-center gap-2 text-xs font-semibold">
                      {c.category === null ? <Layers size={13} aria-hidden /> : <span className="h-2.5 w-2.5 rounded-full ring-2 ring-white/40" style={{ background: colorOf.get(c.category) }} aria-hidden />}
                      <span className="truncate">{c.category ?? 'All types'}</span>
                    </span>
                    <span className="mt-2 block text-lg font-semibold tracking-tight tabular-nums">{money(c.revenuePaise)}</span>
                    <span className={cx('block text-xs tabular-nums', on ? 'text-white/75' : 'text-slate-600')}>
                      {c.quantity} sold{c.category !== null && ` · ${Math.round((c.revenuePaise / Math.max(1, rm.revenuePaise)) * 100)}%`}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Search */}
            <div className="relative mt-5">
              <Search size={16} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-slate-500" aria-hidden />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search an item or type"
                aria-label="Search ready-made items"
                className="frost-inset h-11 w-full rounded-full pr-10 pl-10 text-sm font-medium text-slate-900 transition-shadow outline-none placeholder:text-slate-500 focus:bg-white focus:shadow-[0_0_0_2px_#fb923c]"
              />
              {query && (
                <button type="button" aria-label="Clear search" onClick={() => setQuery('')} className="absolute top-1/2 right-2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-slate-500 hover:bg-slate-900/10 hover:text-slate-800">
                  <X size={15} aria-hidden />
                </button>
              )}
            </div>

            {/* Items */}
            {shown.length === 0 ? (
              <p className="py-10 text-center text-sm text-slate-600">No ready-made item matches. Clear the search or pick another type.</p>
            ) : (
              <ol className="mt-3 divide-y divide-slate-900/[0.06]">
                {shown.map((i, n) => (
                  <li key={i.name} className="animate-card-rise py-3.5" style={{ animationDelay: `${Math.min(n, 10) * 35}ms` }}>
                    <div className="flex items-center gap-3">
                      <span
                        className={cx(
                          'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-semibold tabular-nums',
                          n === 0 ? 'bg-amber-500/20 text-amber-700' : n === 1 ? 'bg-slate-900/10 text-slate-700' : n === 2 ? 'bg-orange-500/15 text-orange-700' : 'bg-slate-900/[0.05] text-slate-500',
                        )}
                      >
                        {n + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[15px] font-semibold text-slate-900">{i.name}</p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600">
                          <span className="inline-flex items-center gap-1 rounded-full bg-slate-900/[0.06] px-2 py-px font-medium text-slate-700">
                            <span className="h-1.5 w-1.5 rounded-full" style={{ background: colorOf.get(i.category) }} aria-hidden />
                            {i.category}
                          </span>
                          <span className="tabular-nums">
                            {money(Math.round(i.revenuePaise / Math.max(1, i.quantity)))} each · {plural(i.orders, 'order', 'orders')}
                          </span>
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-[15px] font-semibold text-slate-900 tabular-nums">{money(i.revenuePaise)}</p>
                        <p className="text-xs text-slate-600 tabular-nums">{i.quantity} sold</p>
                      </div>
                    </div>
                    <div className="mt-2.5 ml-12 h-1.5 overflow-hidden rounded-full bg-slate-900/[0.07]">
                      <div
                        className="h-full rounded-full transition-all duration-500"
                        style={{ width: `${Math.max(2, ((sort === 'quantity' ? i.quantity : i.revenuePaise) / barMax) * 100)}%`, background: colorOf.get(i.category) }}
                      />
                    </div>
                  </li>
                ))}
              </ol>
            )}

            {shown.length > 0 && (
              <div className="frost-inset mt-2 flex items-center justify-between gap-3 rounded-2xl px-4 py-3 text-sm">
                <span className="font-medium text-slate-600">
                  {plural(shown.length, 'item', 'items')}
                  {(activeType !== null || query.trim()) && ' shown'} · {shownQty.toLocaleString()} sold
                </span>
                <span className="font-semibold text-slate-900 tabular-nums">{money(shownPaise)}</span>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
