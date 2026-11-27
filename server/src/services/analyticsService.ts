import { and, desc, eq, gte, inArray, lt, ne } from 'drizzle-orm';
import type { DB } from '../db/client';
import { billOrders, bills, menuCategories, menuItems, orderItems, orders, payments, type PaymentMethod } from '../db/schema';
import { AppError } from '../lib/errors';
import { creditTotals, type CreditTotals } from '../lib/credit';
import { derivePaymentStatus, paidMethod, type OrderPaymentStatus } from '../lib/paymentStatus';

/**
 * Owner-facing figures for a range of LOCAL days (inclusive). Same accounting rules as the daily
 * summary: a sale counts on the day its payment completed, a refund on the day it was recorded,
 * and failed / uncertain attempts are never revenue. Item figures use the price at the time of sale.
 */

export const MAX_RANGE_DAYS = 366;

interface Totals {
  grossPaise: number;
  refundPaise: number;
  netPaise: number;
  paidCount: number;
  orderCount: number;
  cancelledCount: number;
}

export interface Bucket {
  count: number;
  totalPaise: number;
}

/** Ready-made items (cold drinks, cakes...) sold in the period; kept out of the main sales figures. */
export interface ReadyMadeSales {
  quantity: number;
  /** Price of the ready-made items on paid orders (before any bill discount or tax). */
  revenuePaise: number;
  /** Paid orders that had at least one ready-made item. */
  orderCount: number;
  /** Every ready-made item sold, best earner first. `category` is its type (Cold drinks, Cakes...), `orders` how many orders had it. */
  items: { name: string; category: string; quantity: number; revenuePaise: number; orders: number }[];
  /** The same sales grouped by type (the item's menu category). */
  byCategory: { category: string; quantity: number; revenuePaise: number }[];
  byDay: { date: string; quantity: number; revenuePaise: number }[];
  /** Per hour of the day the order was paid; `count` is units sold. */
  byHour: Bucket[];
  /** `count` is orders. */
  byType: { DINE_IN: Bucket; TAKEAWAY: Bucket };
}

export interface AnalyticsDTO {
  from: string;
  to: string;
  days: number;
  totals: Totals & { avgOrderPaise: number; discountPaise: number; taxPaise: number; itemsSold: number };
  previous: Totals & { avgOrderPaise: number; readyMadePaise: number; readyMadeQuantity: number };
  /** Ready-made sales, shown separately: the item figures below (top / slow / categories / items sold) leave them out. */
  readyMade: ReadyMadeSales;
  byDay: { date: string; netPaise: number; orders: number }[];
  byHour: Bucket[];
  byWeekday: Bucket[];
  /** Credit (pay later): given and collected in this period, and what is owed right now. */
  credit: CreditTotals;
  byMethod: Record<PaymentMethod, Bucket>;
  byType: { DINE_IN: Bucket; TAKEAWAY: Bucket };
  byTable: { table: string; count: number; totalPaise: number }[];
  topItems: { name: string; quantity: number; revenuePaise: number }[];
  slowItems: { name: string; quantity: number; revenuePaise: number }[];
  byCategory: { category: string; quantity: number; revenuePaise: number }[];
}

export interface HistoryRowDTO {
  id: number;
  orderNumber: string;
  createdAt: string;
  orderType: 'DINE_IN' | 'TAKEAWAY';
  tableNumber: string | null;
  status: string;
  paymentStatus: OrderPaymentStatus;
  paymentMethod: PaymentMethod | null;
  totalPaise: number;
  itemCount: number;
  itemsSummary: string;
  /** How much of this order is ready-made items (cold drinks, cakes...); 0 when none. */
  readyMadePaise: number;
  /** Discount given on this order's bill; 0 when none. */
  discountPaise: number;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const startOfDay = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const chunks = <T>(list: T[], size = 500): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};

function range(fromKey: string, toKey: string) {
  const start = startOfDay(fromKey);
  const last = startOfDay(toKey);
  const end = new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1); // next local midnight
  const days = Math.round((end.getTime() - start.getTime()) / 86_400_000);
  if (days < 1) throw new AppError(400, 'VALIDATION_ERROR', 'The end date is before the start date');
  if (days > MAX_RANGE_DAYS) throw new AppError(400, 'VALIDATION_ERROR', `Choose at most ${MAX_RANGE_DAYS} days`);
  return { start, end, days };
}

export function createAnalyticsService(db: DB) {
  const salesIn = (start: Date, end: Date) =>
    db
      .select({ p: payments, o: orders })
      .from(payments)
      .innerJoin(orders, eq(payments.orderId, orders.id))
      .where(and(inArray(payments.status, ['SUCCEEDED', 'REFUNDED']), gte(payments.completedAt, start), lt(payments.completedAt, end)))
      .all();

  const refundsIn = (start: Date, end: Date) =>
    db.select().from(payments).where(and(eq(payments.status, 'REFUNDED'), gte(payments.refundedAt, start), lt(payments.refundedAt, end))).all();

  /**
   * Which orders each payment paid for. A table bill is paid with ONE payment, recorded under one of its orders,
   * but it covers every ticket on the bill, so item figures must follow the bill, not just that one order.
   */
  function ordersCoveredBy(sales: ReturnType<typeof salesIn>) {
    const billIds = [...new Set(sales.flatMap((s) => (s.p.billId === null ? [] : [s.p.billId])))];
    const onBill = new Map<number, number[]>();
    for (const ids of chunks(billIds)) {
      for (const r of db.select().from(billOrders).where(inArray(billOrders.billId, ids)).all()) onBill.set(r.billId, [...(onBill.get(r.billId) ?? []), r.orderId]);
    }
    const covered = new Map<number, (typeof sales)[number]>();
    for (const s of sales) {
      for (const orderId of (s.p.billId !== null && onBill.get(s.p.billId)) || [s.o.id]) covered.set(orderId, s);
    }
    return covered;
  }

  function totals(start: Date, end: Date): Totals & { avgOrderPaise: number } {
    const sales = salesIn(start, end);
    const refunds = refundsIn(start, end);
    const grossPaise = sales.reduce((s, r) => s + r.p.amountPaise, 0);
    const refundPaise = refunds.reduce((s, p) => s + p.amountPaise, 0);
    const created = db.select({ status: orders.status }).from(orders).where(and(gte(orders.createdAt, start), lt(orders.createdAt, end))).all();
    const cancelledCount = created.filter((o) => o.status === 'CANCELLED').length;
    return {
      grossPaise,
      refundPaise,
      netPaise: grossPaise - refundPaise,
      paidCount: sales.length,
      orderCount: created.length - cancelledCount,
      cancelledCount,
      avgOrderPaise: sales.length ? Math.round(grossPaise / sales.length) : 0,
    };
  }

  /** Ready-made lines on orders that were paid (and not refunded) in the period. */
  function readyMadeIn(start: Date, end: Date, hourOf: (d: Date) => number = (d) => d.getHours()): ReadyMadeSales {
    // When and how each paid order was sold (an order paid in parts counts once, at its last payment).
    const paid = new Map<number, { at: Date; type: 'DINE_IN' | 'TAKEAWAY' }>();
    for (const [orderId, s] of ordersCoveredBy(salesIn(start, end).filter((x) => x.p.status === 'SUCCEEDED'))) {
      paid.set(orderId, { at: s.p.completedAt!, type: s.o.orderType });
    }

    const categoryOf = categoryNames();
    const itemMap = new Map<string, { category: string; quantity: number; revenuePaise: number; orderIds: Set<number> }>();
    const catMap = new Map<string, { quantity: number; revenuePaise: number }>();
    const dayMap = new Map<string, { quantity: number; revenuePaise: number }>();
    for (let d = new Date(start); d < end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) dayMap.set(dayKey(d), { quantity: 0, revenuePaise: 0 });
    const byHour: Bucket[] = Array.from({ length: 24 }, () => ({ count: 0, totalPaise: 0 }));
    const byType: ReadyMadeSales['byType'] = { DINE_IN: { count: 0, totalPaise: 0 }, TAKEAWAY: { count: 0, totalPaise: 0 } };
    const orderIds = new Set<number>();

    for (const ids of chunks([...paid.keys()])) {
      for (const it of db.select().from(orderItems).where(and(inArray(orderItems.orderId, ids), eq(orderItems.noKitchen, true))).all()) {
        const sale = paid.get(it.orderId)!;
        const i = itemMap.get(it.itemName) ?? {
          category: (it.menuItemId !== null && categoryOf.get(it.menuItemId)) || 'Other',
          quantity: 0,
          revenuePaise: 0,
          orderIds: new Set<number>(),
        };
        i.quantity += it.quantity;
        i.revenuePaise += it.lineTotalPaise;
        i.orderIds.add(it.orderId);
        itemMap.set(it.itemName, i);
        const c = catMap.get(i.category) ?? { quantity: 0, revenuePaise: 0 };
        c.quantity += it.quantity;
        c.revenuePaise += it.lineTotalPaise;
        catMap.set(i.category, c);
        const day = dayMap.get(dayKey(sale.at));
        if (day) {
          day.quantity += it.quantity;
          day.revenuePaise += it.lineTotalPaise;
        }
        const hour = byHour[hourOf(sale.at)];
        hour.count += it.quantity;
        hour.totalPaise += it.lineTotalPaise;
        if (!orderIds.has(it.orderId)) byType[sale.type].count++;
        byType[sale.type].totalPaise += it.lineTotalPaise;
        orderIds.add(it.orderId);
      }
    }
    const items = [...itemMap]
      .map(([name, v]) => ({ name, category: v.category, quantity: v.quantity, revenuePaise: v.revenuePaise, orders: v.orderIds.size }))
      .sort((a, b) => b.revenuePaise - a.revenuePaise || b.quantity - a.quantity);
    return {
      quantity: items.reduce((n, i) => n + i.quantity, 0),
      revenuePaise: items.reduce((n, i) => n + i.revenuePaise, 0),
      orderCount: orderIds.size,
      items,
      byCategory: [...catMap].map(([category, v]) => ({ category, ...v })).sort((a, b) => b.revenuePaise - a.revenuePaise),
      byDay: [...dayMap].map(([date, v]) => ({ date, ...v })),
      byHour,
      byType,
    };
  }

  /** Menu item id -> its category name (as the menu is now). */
  function categoryNames() {
    return new Map<number, string>(
      db
        .select({ id: menuItems.id, category: menuCategories.name })
        .from(menuItems)
        .innerJoin(menuCategories, eq(menuItems.categoryId, menuCategories.id))
        .all()
        .map((r) => [r.id, r.category]),
    );
  }

  return {
    analytics(fromKey: string, toKey: string, tzOffsetMinutes?: number): AnalyticsDTO {
      // Hour and weekday of a sale in the viewer's timezone (the server's own clock is used when none is given).
      const local = (d: Date) => (tzOffsetMinutes === undefined ? { hour: d.getHours(), weekday: d.getDay() } : (() => {
        const s = new Date(d.getTime() - tzOffsetMinutes * 60_000);
        return { hour: s.getUTCHours(), weekday: s.getUTCDay() };
      })());
      const { start, end, days } = range(fromKey, toKey);
      const current = totals(start, end);
      const prevStart = new Date(start.getFullYear(), start.getMonth(), start.getDate() - days);
      const before = readyMadeIn(prevStart, start);
      const previous = { ...totals(prevStart, start), readyMadePaise: before.revenuePaise, readyMadeQuantity: before.quantity };
      const readyMade = readyMadeIn(start, end, (d) => local(d).hour);

      const sales = salesIn(start, end);
      const refunds = refundsIn(start, end);

      const dayMap = new Map<string, { netPaise: number; orders: number }>();
      for (let i = 0; i < days; i++) dayMap.set(dayKey(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)), { netPaise: 0, orders: 0 });
      const byHour: Bucket[] = Array.from({ length: 24 }, () => ({ count: 0, totalPaise: 0 }));
      const byWeekday: Bucket[] = Array.from({ length: 7 }, () => ({ count: 0, totalPaise: 0 }));
      const byMethod: AnalyticsDTO['byMethod'] = {
        CASH: { count: 0, totalPaise: 0 },
        UPI_MANUAL: { count: 0, totalPaise: 0 },
        TERMINAL: { count: 0, totalPaise: 0 },
        CREDIT: { count: 0, totalPaise: 0 },
      };
      const byType: AnalyticsDTO['byType'] = { DINE_IN: { count: 0, totalPaise: 0 }, TAKEAWAY: { count: 0, totalPaise: 0 } };
      const tableMap = new Map<string, { count: number; totalPaise: number }>();

      for (const { p, o } of sales) {
        const at = p.completedAt!;
        const day = dayMap.get(dayKey(at));
        if (day) {
          day.netPaise += p.amountPaise;
          day.orders++;
        }
        const when = local(at);
        byHour[when.hour].count++;
        byHour[when.hour].totalPaise += p.amountPaise;
        byWeekday[when.weekday].count++;
        byWeekday[when.weekday].totalPaise += p.amountPaise;
        byMethod[p.method].count++;
        byMethod[p.method].totalPaise += p.amountPaise;
        byType[o.orderType].count++;
        byType[o.orderType].totalPaise += p.amountPaise;
        if (o.orderType === 'DINE_IN' && o.tableNumber) {
          const t = tableMap.get(o.tableNumber) ?? { count: 0, totalPaise: 0 };
          t.count++;
          t.totalPaise += p.amountPaise;
          tableMap.set(o.tableNumber, t);
        }
      }
      for (const r of refunds) {
        const day = dayMap.get(dayKey(r.refundedAt!));
        if (day) day.netPaise -= r.amountPaise;
      }

      // Items and discounts/tax come from orders that are paid (not refunded) in this range.
      const succeeded = sales.filter((s) => s.p.status === 'SUCCEEDED');
      const paidIds = [...ordersCoveredBy(succeeded).keys()];
      const itemMap = new Map<string, { quantity: number; revenuePaise: number }>();
      const catMap = new Map<string, { quantity: number; revenuePaise: number }>();
      const categoryOf = categoryNames();
      let itemsSold = 0;
      let discountPaise = 0;
      let taxPaise = 0;
      for (const ids of chunks(paidIds)) {
        for (const it of db.select().from(orderItems).where(inArray(orderItems.orderId, ids)).all()) {
          if (it.noKitchen) continue; // reported separately under readyMade
          itemsSold += it.quantity;
          const i = itemMap.get(it.itemName) ?? { quantity: 0, revenuePaise: 0 };
          i.quantity += it.quantity;
          i.revenuePaise += it.lineTotalPaise;
          itemMap.set(it.itemName, i);
          const cat = (it.menuItemId !== null && categoryOf.get(it.menuItemId)) || 'Other';
          const c = catMap.get(cat) ?? { quantity: 0, revenuePaise: 0 };
          c.quantity += it.quantity;
          c.revenuePaise += it.lineTotalPaise;
          catMap.set(cat, c);
        }
      }
      // Discount and tax come from the bills that were actually paid, each counted once.
      for (const ids of chunks([...new Set(succeeded.flatMap((s) => (s.p.billId === null ? [] : [s.p.billId])))])) {
        for (const b of db.select().from(bills).where(inArray(bills.id, ids)).all()) {
          discountPaise += b.discountPaise;
          taxPaise += b.taxPaise;
        }
      }
      const items = [...itemMap].map(([name, v]) => ({ name, ...v }));

      return {
        from: fromKey,
        to: toKey,
        days,
        totals: { ...current, discountPaise, taxPaise, itemsSold },
        previous,
        readyMade,
        byDay: [...dayMap].map(([date, v]) => ({ date, ...v })),
        byHour,
        byWeekday,
        byMethod,
        credit: creditTotals(db, start, end),
        byType,
        byTable: [...tableMap].map(([table, v]) => ({ table, ...v })).sort((a, b) => b.totalPaise - a.totalPaise).slice(0, 8),
        topItems: [...items].sort((a, b) => b.quantity - a.quantity || b.revenuePaise - a.revenuePaise).slice(0, 10),
        slowItems: [...items].sort((a, b) => a.quantity - b.quantity || a.revenuePaise - b.revenuePaise).slice(0, 5),
        byCategory: [...catMap].map(([category, v]) => ({ category, ...v })).sort((a, b) => b.revenuePaise - a.revenuePaise),
      };
    },

    /** Every order created in the range (newest first), with search and filters, paged. */
    history(opts: {
      from: string;
      to: string;
      q?: string;
      payment?: OrderPaymentStatus | 'CANCELLED';
      type?: 'DINE_IN' | 'TAKEAWAY';
      limit: number;
      offset: number;
    }): { total: number; rows: HistoryRowDTO[] } {
      const { start, end } = range(opts.from, opts.to);
      const found = db.query.orders
        .findMany({
          where: and(gte(orders.createdAt, start), lt(orders.createdAt, end), opts.type ? eq(orders.orderType, opts.type) : undefined),
          orderBy: [desc(orders.createdAt), desc(orders.id)],
          with: { bill: true, payments: true, items: true },
        })
        .sync();

      // An order settled through a table bill has its payment recorded on the bill (under the first order of
      // that bill), so look payments up through the bill too, exactly like the order screens do.
      const ids = found.map((o) => o.id);
      const viaBill = new Map<number, (typeof payments.$inferSelect)[]>();
      if (ids.length > 0) {
        const linked = db
          .select({ orderId: billOrders.orderId, p: payments })
          .from(billOrders)
          .innerJoin(payments, eq(payments.billId, billOrders.billId))
          .where(inArray(billOrders.orderId, ids))
          .all();
        for (const l of linked) viaBill.set(l.orderId, [...(viaBill.get(l.orderId) ?? []), l.p]);
      }
      const paymentsOf = (o: (typeof found)[number]) => (o.payments.length > 0 ? o.payments : (viaBill.get(o.id) ?? []));

      const billReadyMade = new Map<number, number>();
      for (const billIds of chunks(found.flatMap((o) => (o.bill ? [o.bill.id] : [])))) {
        const lines = db
          .select({ billId: billOrders.billId, paise: orderItems.lineTotalPaise })
          .from(billOrders)
          .innerJoin(orderItems, eq(orderItems.orderId, billOrders.orderId))
          .where(and(inArray(billOrders.billId, billIds), eq(orderItems.noKitchen, true)))
          .all();
        for (const l of lines) billReadyMade.set(l.billId, (billReadyMade.get(l.billId) ?? 0) + l.paise);
      }

      const q = opts.q?.trim().toLowerCase();
      const rows = found
        .map<HistoryRowDTO>((o) => ({
          id: o.id,
          orderNumber: o.orderNumber,
          createdAt: o.createdAt.toISOString(),
          orderType: o.orderType,
          tableNumber: o.tableNumber,
          status: o.status,
          paymentStatus: derivePaymentStatus(paymentsOf(o)),
          paymentMethod: paidMethod(paymentsOf(o)),
          totalPaise: o.bill?.totalPaise ?? o.subtotalPaise,
          itemCount: o.items.reduce((s, i) => s + i.quantity, 0),
          itemsSummary: o.items.map((i) => `${i.quantity}× ${i.itemName}`).join(', '),
          discountPaise: o.bill?.discountPaise ?? 0,
          // Falls back to the order's own lines when it has no bill of its own (or the bill has no order links).
          readyMadePaise: (o.bill && billReadyMade.get(o.bill.id)) || o.items.filter((i) => i.noKitchen).reduce((s, i) => s + i.lineTotalPaise, 0),
        }))
        .filter((r) => {
          if (opts.payment === 'CANCELLED') return r.status === 'CANCELLED';
          if (opts.payment && (r.paymentStatus !== opts.payment || r.status === 'CANCELLED')) return false;
          if (q && !`${r.orderNumber} ${r.tableNumber ?? ''} ${r.itemsSummary}`.toLowerCase().includes(q)) return false;
          return true;
        });
      return { total: rows.length, rows: rows.slice(opts.offset, opts.offset + opts.limit) };
    },
  };
}

export type AnalyticsService = ReturnType<typeof createAnalyticsService>;
