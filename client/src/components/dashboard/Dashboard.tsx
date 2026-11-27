import {
  Banknote,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clock,
  Crown,
  HandCoins,
  LayoutDashboard,
  Loader2,
  Package,
  Percent,
  Receipt,
  ReceiptText,
  RotateCcw,
  RotateCw,
  ShoppingBasket,
  Smartphone,
  TrendingUp,
  Utensils,
  UtensilsCrossed,
  type LucideIcon,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, ApiError } from '../../api/client';
import type { Analytics } from '../../api/types';
import { cx } from '../../lib/cx';
import { formatPaise } from '../../lib/money';
import { useLiveOrders } from '../../state/LiveOrders';
import { Card, Columns, compactRupees, Delta, RankBars, Split } from './charts';
import { fromKey, hourLabel, hourWindow, PRESET_LABELS, presetRange, shortDate, shiftDay, toKey, type Preset } from './dates';
import { CreditBook } from '../CreditBook';
import { Backdrop, Count, IconTile, Money, OVERLINE, Segmented, Spark } from './glass';
import { OrderHistory } from './OrderHistory';
import { ReadyMadeCard, ReadyMadeScreen } from './ReadyMade';

type Section = 'overview' | 'items' | 'history' | 'credit';
const SECTIONS: { value: Section; label: string; icon: LucideIcon }[] = [
  { value: 'overview', label: 'Overview', icon: LayoutDashboard },
  { value: 'items', label: 'Menu', icon: Utensils },
  { value: 'history', label: 'Orders', icon: ReceiptText },
  { value: 'credit', label: 'Credit', icon: HandCoins },
];
const PRESET_OPTIONS = (Object.keys(PRESET_LABELS) as Preset[]).map((p) => ({ value: p, label: PRESET_LABELS[p] }));

/** Chart colours: the brand orange for money, a calm blue for counts, then supporting hues. */
const ORANGE = '#f97316';
const BLUE = '#0ea5e9';
const GREEN = '#10b981';
const VIOLET = '#8b5cf6';
const AMBER = '#f59e0b';

const ordersCount = (n: number) => `${n} ${n === 1 ? 'order' : 'orders'}`;

/** Round control on the bar of controls: quiet until hovered. */
const BAR_BUTTON =
  'flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-600 transition-all hover:bg-white hover:text-slate-900 hover:shadow-sm active:scale-90 disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:shadow-none';

export function Dashboard({
  onOpenOrder,
  onSwitchToPhone,
}: {
  onOpenOrder: (orderId: number) => void;
  onSwitchToPhone?: () => void;
}) {
  const { subscribe } = useLiveOrders();
  const [preset, setPreset] = useState<Preset>('today');
  const [range, setRange] = useState(() => presetRange('today'));
  const [section, setSection] = useState<Section>('overview');
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // The ready-made sales screen, opened from its card on the overview. The date controls above keep working on it.
  const [readyOpen, setReadyOpen] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const showReadyMade = (open: boolean) => {
    setReadyOpen(open);
    scroller.current?.scrollTo({ top: 0 });
  };
  const go = (s: Section) => {
    setSection(s);
    setReadyOpen(false);
    scroller.current?.scrollTo({ top: 0 });
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.analytics(range.from, range.to));
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not load the dashboard');
    } finally {
      setLoading(false);
    }
  }, [range]);

  useEffect(() => {
    void load();
  }, [load]);

  // Ranges that include today follow live orders and payments.
  const includesToday = range.to === toKey(new Date());
  useEffect(() => (includesToday ? subscribe(() => void load()) : undefined), [includesToday, subscribe, load]);

  const isSingleDay = range.from === range.to;
  const todayKey = toKey(new Date());
  const isToday = isSingleDay && range.from === todayKey;

  function choose(p: Preset) {
    setPreset(p);
    if (p !== 'custom') setRange(presetRange(p));
  }

  /** Show one day, and light up the preset it matches (if any). */
  function showDay(day: string) {
    if (!day || day > todayKey) return;
    setRange({ from: day, to: day });
    setPreset(day === todayKey ? 'today' : day === shiftDay(todayKey, -1) ? 'yesterday' : 'custom');
  }

  function stepDay(offset: number) {
    showDay(shiftDay(isSingleDay ? range.from : offset < 0 ? range.from : range.to, offset));
  }

  const rangeLabel =
    range.from === range.to
      ? fromKey(range.from).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
      : `${shortDate(range.from)} – ${shortDate(range.to)}, ${fromKey(range.to).getFullYear()}`;

  const insights = useMemo(() => {
    if (!data) return null;
    return { hour: data.byHour.reduce((best, h, i) => (h.count > data.byHour[best].count ? i : best), 0) };
  }, [data]);

  return (
    <div className="relative flex min-h-0 w-full max-w-full min-w-0 flex-1 flex-col overflow-hidden">
      <Backdrop />

      <div ref={scroller} className="relative flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">
        {/* Bar of controls: the one true glass layer, it floats over the content as it scrolls. */}
        <header className="frost-bar sticky top-0 z-20 px-4 py-3 sm:px-6 lg:px-8">
          <div className="mx-auto flex max-w-7xl flex-col gap-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
              <div className="mr-auto flex items-center gap-3">
                <h1 className="text-[26px] leading-none font-semibold tracking-[-0.03em] text-slate-900">Sales</h1>
                {includesToday && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/12 px-2.5 py-1 text-[11px] font-semibold text-emerald-700" title="Figures follow orders and payments as they happen">
                    <span className="relative flex h-1.5 w-1.5">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-70" />
                      <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    </span>
                    Live
                  </span>
                )}
              </div>

              {/* Day stepper: the date itself opens the calendar */}
              <div className="flex items-center rounded-full bg-slate-900/[0.06] p-1">
                <button type="button" aria-label="Previous day" title="Previous day" onClick={() => stepDay(-1)} className={cx(BAR_BUTTON, 'h-8 w-8')}>
                  <ChevronLeft size={17} aria-hidden />
                </button>
                <label className="group relative flex h-8 cursor-pointer items-center gap-2 rounded-full px-3 text-[13px] font-semibold text-slate-900 transition-colors hover:bg-white/70" title="Pick a date">
                  <CalendarDays size={15} className="shrink-0 text-orange-500" aria-hidden />
                  <span className="min-w-36 truncate text-center lg:min-w-52">{rangeLabel}</span>
                  <input
                    type="date"
                    aria-label="Pick a date"
                    max={todayKey}
                    value={isSingleDay ? range.from : range.to}
                    onChange={(e) => showDay(e.target.value)}
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  />
                </label>
                <button type="button" aria-label="Next day" title={isToday ? 'Already at today' : 'Next day'} disabled={isToday} onClick={() => stepDay(1)} className={cx(BAR_BUTTON, 'h-8 w-8')}>
                  <ChevronRight size={17} aria-hidden />
                </button>
              </div>

              <div className="flex items-center gap-1 rounded-full bg-slate-900/[0.06] p-1">
                {onSwitchToPhone && (
                  <button type="button" aria-label="Phone layout" title="Phone layout" onClick={onSwitchToPhone} className={cx(BAR_BUTTON, 'h-8 w-8')}>
                    <Smartphone size={16} aria-hidden />
                  </button>
                )}
                <button type="button" aria-label="Refresh" title="Refresh" disabled={loading} onClick={() => void load()} className={cx(BAR_BUTTON, 'h-8 w-8')}>
                  <RotateCw size={16} className={cx(loading && 'animate-spin text-orange-500')} aria-hidden />
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
              <Segmented tabs label="Dashboard sections" value={section} onChange={go} options={SECTIONS} />
              <div className="flex max-w-full flex-wrap items-center gap-2">
                {preset === 'custom' && (
                  <div className="flex h-9 items-center gap-2 rounded-full bg-white/80 px-3 text-xs font-semibold text-slate-600 shadow-sm ring-1 ring-slate-900/5">
                    <input
                      type="date"
                      aria-label="From date"
                      value={range.from}
                      max={range.to || todayKey}
                      onChange={(e) => {
                        const from = e.target.value;
                        if (from) setRange((r) => ({ from, to: r.to < from ? from : r.to }));
                      }}
                      className="bg-transparent font-semibold text-slate-900 outline-none"
                    />
                    <span aria-hidden>to</span>
                    <input
                      type="date"
                      aria-label="To date"
                      value={range.to}
                      min={range.from}
                      max={todayKey}
                      onChange={(e) => {
                        const to = e.target.value;
                        if (to) setRange((r) => ({ from: r.from > to ? to : r.from, to }));
                      }}
                      className="bg-transparent font-semibold text-slate-900 outline-none"
                    />
                  </div>
                )}
                <Segmented size="sm" label="Date range" value={preset} onChange={choose} options={PRESET_OPTIONS} />
              </div>
            </div>
          </div>
        </header>

        {/* Content */}
        <main className="relative mx-auto w-full max-w-7xl space-y-6 px-4 pt-6 pb-24 sm:px-6 md:pb-10 lg:px-8">
          {error && (
            <div role="alert" className="flex items-center gap-2.5 rounded-2xl bg-rose-500/12 px-4 py-3 text-sm font-medium text-rose-700 ring-1 ring-rose-500/15">
              <CircleAlert size={18} aria-hidden /> {error}
            </div>
          )}

          {section === 'credit' ? (
            <CreditBook light />
          ) : section === 'history' ? (
            <OrderHistory from={range.from} to={range.to} onOpenOrder={onOpenOrder} />
          ) : !data || !insights ? (
            !error && (
              <div className="frost flex h-72 items-center justify-center gap-2.5 rounded-[32px] text-slate-600">
                <Loader2 size={22} className="animate-spin text-orange-500" aria-hidden />
                <span className="text-sm font-medium">Loading sales…</span>
              </div>
            )
          ) : section === 'overview' && readyOpen ? (
            <ReadyMadeScreen data={data} rangeLabel={rangeLabel} onBack={() => showReadyMade(false)} />
          ) : section === 'overview' ? (
            <Overview data={data} peakHour={insights.hour} onOpenReadyMade={() => showReadyMade(true)} onOpenSection={go} />
          ) : (
            <MenuPerformance data={data} />
          )}
        </main>
      </div>
    </div>
  );
}

// --- Overview ----------------------------------------------------------------

/** One figure on a frosted tile. With `onClick` the whole tile is a button. */
function Metric({
  icon,
  tint,
  label,
  value,
  delta,
  children,
  onClick,
  delay = 0,
}: {
  icon: LucideIcon;
  tint: string;
  label: string;
  value: ReactNode;
  delta?: ReactNode;
  children?: ReactNode;
  onClick?: () => void;
  delay?: number;
}) {
  const body = (
    <>
      <span className="flex items-start justify-between gap-2">
        <IconTile icon={icon} tint={tint} />
        {delta}
      </span>
      <span className="mt-4 block">
        <span className={cx(OVERLINE, 'block')}>{label}</span>
        <span className="mt-1 block truncate text-[28px] leading-tight font-semibold tracking-[-0.03em] text-slate-900 tabular-nums">{value}</span>
        {children && <span className="mt-1 block text-[13px] text-slate-600">{children}</span>}
      </span>
    </>
  );
  const cls = 'frost animate-card-rise flex min-w-0 flex-col justify-between rounded-[28px] p-5 text-left';
  return onClick ? (
    <button type="button" onClick={onClick} className={cx(cls, 'frost-lift active:scale-[0.98]')} style={{ animationDelay: `${delay}ms` }}>
      {body}
    </button>
  ) : (
    <div className={cls} style={{ animationDelay: `${delay}ms` }}>
      {body}
    </div>
  );
}

/** A short fact with an icon: who, what or when did best. */
function Insight({ icon, tint, label, title, children }: { icon: LucideIcon; tint: string; label: string; title: string; children: ReactNode }) {
  return (
    <div className="frost flex items-center gap-3.5 rounded-[24px] p-4">
      <IconTile icon={icon} tint={tint} size="lg" />
      <div className="min-w-0 flex-1">
        <p className={OVERLINE}>{label}</p>
        <p className="mt-0.5 truncate text-[15px] font-semibold text-slate-900" title={title}>
          {title}
        </p>
        <div className="text-[13px] text-slate-600">{children}</div>
      </div>
    </div>
  );
}

/**
 * The owner's first look:
 * 1. Net revenue (with its trend line) and four key figures
 * 2. Ready-made sales, which opens its own screen
 * 3. Best hour, dish, channel and table
 * 4. Sales through the day (or across the range)
 * 5. How the money came in, and the audit figures
 */
function Overview({
  data,
  peakHour,
  onOpenReadyMade,
  onOpenSection,
}: {
  data: Analytics;
  peakHour: number;
  onOpenReadyMade: () => void;
  onOpenSection: (s: Section) => void;
}) {
  const t = data.totals;
  const p = data.previous;
  const single = data.days === 1;
  const hasSales = t.paidCount > 0;
  const [chartMetric, setChartMetric] = useState<'revenue' | 'orders'>('revenue');

  // Ready-made sales have their own card, so the headline figure leaves them out.
  const net = t.netPaise - data.readyMade.revenuePaise;
  const prevNet = p.netPaise - p.readyMadePaise;

  // The hours the day's chart covers.
  const { lo: h0, hi: h1 } = hourWindow(data.byHour.map((h, i) => (h.count > 0 ? i : -1)).filter((i) => i >= 0));
  const hours = data.byHour.slice(h0, h1 + 1);
  const hourName = (i: number) => hourLabel(h0 + i).replace(' ', '').toLowerCase();

  const chartData = single
    ? hours.map((h, i) => ({
        label: hourName(i),
        value: chartMetric === 'revenue' ? h.totalPaise : h.count,
        tip: chartMetric === 'revenue' ? `${formatPaise(h.totalPaise)} · ${ordersCount(h.count)}` : `${ordersCount(h.count)} · ${formatPaise(h.totalPaise)}`,
      }))
    : data.byDay.map((d) => ({
        label: shortDate(d.date),
        value: chartMetric === 'revenue' ? d.netPaise : d.orders,
        tip: chartMetric === 'revenue' ? `${formatPaise(d.netPaise)} · ${ordersCount(d.orders)}` : `${ordersCount(d.orders)} · ${formatPaise(d.netPaise)}`,
      }));

  const trend = single ? hours.map((h) => h.totalPaise) : data.byDay.map((d) => Math.max(0, d.netPaise));
  const trendEnds = single ? [hourLabel(h0), hourLabel(h1)] : [shortDate(data.from), shortDate(data.to)];

  const paidShare = t.orderCount > 0 ? Math.min(100, Math.round((t.paidCount / t.orderCount) * 100)) : 100;
  const takeawayPct = Math.round((data.byType.TAKEAWAY.count / Math.max(1, t.paidCount)) * 100);
  const dineInPct = 100 - takeawayPct;

  return (
    <div className="space-y-6">
      {/* 1. Net revenue + key figures */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <section aria-label="Net revenue" className="frost animate-card-rise relative overflow-hidden rounded-[32px] p-6 sm:p-8 lg:col-span-7">
          <span aria-hidden className="pointer-events-none absolute -top-24 -right-16 h-72 w-72 rounded-full bg-orange-300/45 blur-3xl" />
          <div className="relative flex h-full flex-col">
            <div className="flex items-center justify-between gap-3">
              <p className={OVERLINE}>Net revenue</p>
              <Delta now={net} before={prevNet} />
            </div>
            <p className="mt-3 text-5xl leading-none font-semibold tracking-[-0.04em] text-slate-900 sm:text-6xl">
              <Money paise={net} />
            </p>
            <p className="mt-3 text-sm leading-relaxed text-slate-600">
              {formatPaise(t.grossPaise)} gross across all items &middot; ready-made sales are counted separately below
            </p>

            {hasSales && (
              <div className="mt-6">
                <Spark values={trend} className="h-16 w-full" />
                <div className="mt-1 flex justify-between text-[11px] font-medium text-slate-500">
                  <span>{trendEnds[0]}</span>
                  <span>{trendEnds[1]}</span>
                </div>
              </div>
            )}

            <dl className="mt-auto grid grid-cols-3 gap-3 pt-6">
              {[
                ['Discounts', formatPaise(t.discountPaise)],
                ['Tax collected', formatPaise(t.taxPaise)],
                ['Refunds', formatPaise(t.refundPaise)],
              ].map(([label, value]) => (
                <div key={label} className="frost-inset min-w-0 rounded-2xl px-4 py-3">
                  <dt className="truncate text-xs font-medium text-slate-600">{label}</dt>
                  <dd className="mt-0.5 truncate text-base font-semibold text-slate-900 tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <div className="grid grid-cols-2 gap-5 lg:col-span-5">
          <Metric icon={Receipt} tint="bg-emerald-500/12 text-emerald-600" label="Orders paid" value={<Count value={t.paidCount} />} delta={<Delta now={t.paidCount} before={p.paidCount} />} delay={60}>
            <span className="mt-1.5 mb-1.5 block h-1.5 overflow-hidden rounded-full bg-slate-900/[0.07]">
              <span className="block h-full rounded-full bg-emerald-500 transition-all duration-500" style={{ width: `${paidShare}%` }} />
            </span>
            {t.orderCount} placed &middot; {t.cancelledCount} cancelled
          </Metric>
          <Metric icon={Banknote} tint="bg-sky-500/12 text-sky-600" label="Average order" value={<Money paise={t.avgOrderPaise} />} delta={<Delta now={t.avgOrderPaise} before={p.avgOrderPaise} />} delay={120}>
            Per paid order
          </Metric>
          <Metric icon={ShoppingBasket} tint="bg-orange-500/12 text-orange-600" label="Items sold" value={<Count value={t.itemsSold} />} delay={180}>
            {t.paidCount ? `${(t.itemsSold / t.paidCount).toFixed(1)} items per order` : 'No paid orders yet'}
          </Metric>
          <Metric
            icon={HandCoins}
            tint="bg-amber-500/15 text-amber-600"
            label="Credit owed"
            value={<Money paise={data.credit.outstandingPaise} />}
            onClick={() => onOpenSection('credit')}
            delay={240}
          >
            {data.credit.owingCustomers > 0 ? `${data.credit.owingCustomers} ${data.credit.owingCustomers === 1 ? 'customer' : 'customers'} · open credit book` : 'Nobody owes · open credit book'}
          </Metric>
        </div>
      </div>

      {/* 2. Ready-made items (cold drinks, cakes...): their own figure, not part of net revenue above. Opens the full screen. */}
      <ReadyMadeCard data={data.readyMade} previousPaise={p.readyMadePaise} onOpen={onOpenReadyMade} />

      {/* 3. Best of the period */}
      {hasSales && (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
          <Insight icon={Clock} tint="bg-amber-500/15 text-amber-600" label="Busiest hour" title={`${hourLabel(peakHour)} – ${hourLabel((peakHour + 1) % 24)}`}>
            {ordersCount(data.byHour[peakHour].count)} &middot; {formatPaise(data.byHour[peakHour].totalPaise)}
          </Insight>
          <Insight icon={Crown} tint="bg-orange-500/12 text-orange-600" label="Star dish" title={data.topItems[0]?.name ?? '—'}>
            {data.topItems[0] ? `${data.topItems[0].quantity} sold · ${formatPaise(data.topItems[0].revenuePaise)}` : 'Nothing sold yet'}
          </Insight>
          <Insight icon={Package} tint="bg-violet-500/12 text-violet-600" label="Dine-in vs packing" title={`${dineInPct}% dine-in`}>
            <span className="mt-1 mb-1 flex h-1.5 gap-0.5 overflow-hidden rounded-full" aria-hidden>
              <span className="h-full rounded-full bg-violet-500" style={{ width: `${dineInPct}%` }} />
              <span className="h-full rounded-full bg-amber-400" style={{ width: `${takeawayPct}%` }} />
            </span>
            {data.byType.DINE_IN.count} dine-in &middot; {data.byType.TAKEAWAY.count} packing
          </Insight>
          <Insight icon={UtensilsCrossed} tint="bg-emerald-500/12 text-emerald-600" label="Top table" title={data.byTable[0] ? `Table ${data.byTable[0].table}` : 'No table orders'}>
            {data.byTable[0] ? `${formatPaise(data.byTable[0].totalPaise)} · ${ordersCount(data.byTable[0].count)}` : 'Dine-in orders show here'}
          </Insight>
        </div>
      )}

      {/* 4. Sales through the day, or across the range */}
      <Card
        title={single ? 'Sales by hour' : 'Sales by day'}
        subtitle={single ? 'When the money came in today' : 'Net sales for each day in the range'}
        action={
          <Segmented
            size="sm"
            label="Chart shows"
            value={chartMetric}
            onChange={setChartMetric}
            options={[
              { value: 'revenue', label: '₹ Revenue' },
              { value: 'orders', label: '# Orders' },
            ]}
          />
        }
      >
        {hasSales ? (
          <Columns
            data={chartData}
            format={chartMetric === 'revenue' ? compactRupees : (v) => String(Math.round(v))}
            labelEvery={single ? 2 : Math.max(1, Math.ceil(chartData.length / 10))}
            highlightMax
            height={220}
            barColor={chartMetric === 'revenue' ? ORANGE : BLUE}
          />
        ) : (
          <p className="py-14 text-center text-sm text-slate-600">No sales in this period yet.</p>
        )}
      </Card>

      {/* 5. How the money came in */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card title="Payment methods" subtitle="How customers paid">
          <Split
            parts={[
              { label: 'UPI', value: data.byMethod.UPI_MANUAL.totalPaise, color: BLUE, count: data.byMethod.UPI_MANUAL.count },
              { label: 'Cash', value: data.byMethod.CASH.totalPaise, color: GREEN, count: data.byMethod.CASH.count },
              { label: 'Card / terminal', value: data.byMethod.TERMINAL.totalPaise, color: VIOLET, count: data.byMethod.TERMINAL.count },
              { label: 'Credit (pay later)', value: data.byMethod.CREDIT.totalPaise, color: AMBER, count: data.byMethod.CREDIT.count },
            ]}
          />
        </Card>

        <Card title="Dine-in vs packing" subtitle="Where the orders were eaten">
          <Split
            parts={[
              { label: 'Dine-in', value: data.byType.DINE_IN.totalPaise, color: VIOLET, count: data.byType.DINE_IN.count },
              { label: 'Packing', value: data.byType.TAKEAWAY.totalPaise, color: AMBER, count: data.byType.TAKEAWAY.count },
            ]}
          />
        </Card>

        <Card title="Tables" subtitle="Dine-in sales for each table">
          <RankBars
            data={data.byTable.map((x) => ({ label: `Table ${x.table}`, value: x.totalPaise, valueLabel: formatPaise(x.totalPaise), sub: ordersCount(x.count) }))}
            color={VIOLET}
            empty="No dine-in orders with a table yet."
          />
        </Card>

        <Card title="Audit" subtitle="Figures to reconcile against the till">
          <dl className="space-y-1 text-sm">
            {(
              [
                [TrendingUp, 'Gross sales', formatPaise(t.grossPaise), false],
                [Percent, 'Discounts given', formatPaise(t.discountPaise), false],
                [ReceiptText, 'Tax collected (GST)', formatPaise(t.taxPaise), false],
                [RotateCcw, 'Cancelled orders', String(t.cancelledCount), t.cancelledCount > 0],
              ] as const
            ).map(([Icon, label, value, warn]) => (
              <div key={label} className="flex items-center justify-between gap-3 rounded-2xl px-2.5 py-2.5 transition-colors hover:bg-white/60">
                <dt className="flex items-center gap-2.5 text-slate-600">
                  <Icon size={16} className="text-slate-400" aria-hidden />
                  {label}
                </dt>
                <dd className={cx('font-semibold tabular-nums', warn ? 'text-rose-600' : 'text-slate-900')}>{value}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>

      <p className="text-center text-xs text-slate-500">Figures follow completed payments as they happen. Ready-made sales are shown on their own and are not part of net revenue.</p>
    </div>
  );
}

// --- Menu --------------------------------------------------------------------

function MenuPerformance({ data }: { data: Analytics }) {
  const totalRevenue = data.byCategory.reduce((s, c) => s + c.revenuePaise, 0) || 1;

  return (
    <div className="space-y-6">
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Best sellers" subtitle="Dishes ordered most, by quantity">
          <RankBars
            data={data.topItems.map((i) => ({ label: i.name, value: i.quantity, valueLabel: `${i.quantity} sold`, sub: formatPaise(i.revenuePaise) }))}
            color={ORANGE}
            empty="No items sold in this period."
          />
        </Card>

        <div className="space-y-5">
          <Card title="Sales by category" subtitle="Share of item sales for each menu category">
            <RankBars
              data={data.byCategory.slice(0, 8).map((c) => ({
                label: c.category,
                value: c.revenuePaise,
                valueLabel: formatPaise(c.revenuePaise),
                sub: `${Math.round((c.revenuePaise / totalRevenue) * 100)}% · ${c.quantity} sold`,
              }))}
              color={BLUE}
              empty="No items sold in this period."
            />
          </Card>

          <Card title="Slow movers" subtitle="Sold least: candidates for a special or a promo">
            <RankBars
              data={data.slowItems.map((i) => ({ label: i.name, value: i.quantity, valueLabel: `${i.quantity} sold`, sub: formatPaise(i.revenuePaise) }))}
              color={AMBER}
              empty="No items sold in this period."
            />
          </Card>
        </div>
      </div>

      <p className="text-center text-xs text-slate-500">Item figures use the price at the time of sale and leave out ready-made items.</p>
    </div>
  );
}
