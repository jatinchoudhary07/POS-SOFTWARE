import { and, desc, eq, inArray, isNull, like, ne, sql } from 'drizzle-orm';
import type { DB } from '../db/client';
import {
  billOrders,
  bills,
  diningTables,
  menuCategories,
  menuItems,
  mergedRequests,
  orderItems,
  orders,
  payments,
  type OrderStatus,
  type PaymentMethod,
  type OrderType,
} from '../db/schema';
import type { EventBus } from '../events';
import { AppError, notFound } from '../lib/errors';
import { lineTotalPaise, MAX_QUANTITY_PER_LINE, subtotalPaise } from '../lib/money';
import { formatOrderNumber, orderNumberPrefix, parseSequence } from '../lib/orderNumber';
import { derivePaymentStatus, paidMethod, type OrderPaymentStatus } from '../lib/paymentStatus';
import type { CreateOrderInput, ReplaceOrderItemsInput } from '../validation';

export interface OrderItemDTO {
  id: number;
  menuItemId: number | null;
  itemName: string;
  unitPricePaise: number;
  quantity: number;
  lineTotalPaise: number;
  /** false for lines added to a running order that the kitchen has not taken yet */
  sentToKitchen: boolean;
  /** a dine-in guest asked for this dish to be packed to take away */
  packed: boolean;
  /** ready-made item (cold drink, cake...): billed, but never shown to the kitchen */
  noKitchen: boolean;
  /** set only while the order's dishes are at different kitchen stages */
  stage?: 'NEW' | 'PREPARING' | 'READY' | 'COMPLETED';
}

export interface OrderDTO {
  id: number;
  orderNumber: string;
  orderType: OrderType;
  tableId: number | null;
  tableNumber: string | null;
  notes: string | null;
  customerName: string | null;
  customerPhone: string | null;
  /** Set when the order was cancelled. */
  cancelReason: string | null;
  /** Kitchen workflow status. */
  status: OrderStatus;
  /** Payment state, derived from payment attempts — independent of `status`. */
  paymentStatus: OrderPaymentStatus;
  paymentMethod: PaymentMethod | null;
  /** Final amount of the bill, once one has been generated (subtotal + tax − discount). */
  billTotalPaise: number | null;
  /** Discount given on the bill (0 when none). */
  discountPaise: number;
  subtotalPaise: number;
  itemCount: number;
  createdAt: string;
  updatedAt: string;
  items: OrderItemDTO[];
}

type OrderWithItems = typeof orders.$inferSelect & {
  items: (typeof orderItems.$inferSelect)[];
  bill: typeof bills.$inferSelect | null;
  payments: (typeof payments.$inferSelect)[];
};

/** Relations loaded with every order. Exported so other services return the same shape. */
export const ORDER_WITH = {
  items: { orderBy: [orderItems.id] },
  bill: true as const,
  payments: true as const,
};

function toOrderDTO(o: OrderWithItems, db?: DB): OrderDTO {
  let bill = o.bill;
  let orderPayments = o.payments;
  if (!bill && db) {
    const bo = db.select().from(billOrders).innerJoin(bills, eq(billOrders.billId, bills.id)).where(eq(billOrders.orderId, o.id)).get();
    if (bo) {
      bill = bo.bills;
      if (orderPayments.length === 0) {
        orderPayments = db.select().from(payments).where(eq(payments.billId, bill.id)).all();
      }
    }
  }

  return {
    id: o.id,
    orderNumber: o.orderNumber,
    orderType: o.orderType,
    tableId: o.tableId,
    tableNumber: o.tableNumber,
    notes: o.notes,
    customerName: o.customerName,
    customerPhone: o.customerPhone,
    cancelReason: o.cancelReason,
    status: o.status,
    paymentStatus: derivePaymentStatus(orderPayments),
    paymentMethod: paidMethod(orderPayments),
    billTotalPaise: bill?.totalPaise ?? null,
    discountPaise: bill?.discountPaise ?? 0,
    subtotalPaise: o.subtotalPaise,
    itemCount: o.items.reduce((n, i) => n + i.quantity, 0),
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
    items: o.items.map((i) => ({
      id: i.id,
      menuItemId: i.menuItemId,
      itemName: i.itemName,
      unitPricePaise: i.unitPricePaise,
      quantity: i.quantity,
      lineTotalPaise: i.lineTotalPaise,
      sentToKitchen: i.kitchenDone,
      packed: i.packed,
      noKitchen: i.noKitchen,
      ...(i.stage ? { stage: i.stage } : {}),
    })),
  };
}

/** The lines the kitchen has to prepare: everything except ready-made items. */
export const kitchenLines = (o: OrderDTO) => o.items.filter((i) => !i.noKitchen);
/** An order with nothing to cook (only ready-made items) never reaches the kitchen. */
export const needsKitchen = (o: OrderDTO) => kitchenLines(o).length > 0;

/**
 * Allowed kitchen workflow moves. COMPLETED is shown to staff as "Served".
 * CANCELLED is reached only through cancel(), never through a status change.
 */
export const STATUS_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  NEW: ['PREPARING'],
  PREPARING: ['READY'],
  READY: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
};

type KitchenStage = Exclude<OrderStatus, 'CANCELLED'>;
const STAGE_ORDER: readonly KitchenStage[] = ['NEW', 'PREPARING', 'READY', 'COMPLETED'];

const STATUS_LABELS: Record<OrderStatus, string> = {
  NEW: 'Sent to kitchen',
  PREPARING: 'Preparing',
  READY: 'Ready',
  COMPLETED: 'Served',
  CANCELLED: 'Cancelled',
};

/**
 * What the kitchen screen needs — and nothing else: no prices, totals or payment state.
 * Sent to KITCHEN logins over REST and Socket.IO.
 */
export interface KitchenOrderDTO {
  id: number;
  orderNumber: string;
  orderType: OrderType;
  tableNumber: string | null;
  notes: string | null;
  status: OrderStatus;
  itemCount: number;
  createdAt: string;
  updatedAt: string;
  items: { id: number; itemName: string; quantity: number; /** already taken by the kitchen (shown dimmed when new items were added) */ sent: boolean; /** to be packed to take away */ packed: boolean; /** set only when the order's dishes are at different stages */ stage?: KitchenStage }[];
}

export function toKitchenOrder(o: OrderDTO): KitchenOrderDTO {
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    orderType: o.orderType,
    tableNumber: o.tableNumber,
    notes: o.notes,
    status: o.status,
    itemCount: kitchenLines(o).reduce((n, i) => n + i.quantity, 0),
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
    items: kitchenLines(o).map((i) => ({ id: i.id, itemName: i.itemName, quantity: i.quantity, sent: i.sentToKitchen, packed: i.packed, ...(i.stage ? { stage: i.stage } : {}) })),
  };
}

export interface UpdateStatusResult {
  order: OrderDTO;
  /** false when the order was already in the requested status (repeated request). */
  changed: boolean;
}

export interface CreateOrderResult {
  order: OrderDTO;
  /** true when this clientRequestId was already used and the existing order is returned. */
  duplicate: boolean;
  /** true when the items were added to the table's existing unpaid order instead of making a new one. */
  merged: boolean;
}

export function createOrderService(db: DB, events: EventBus, now: () => Date = () => new Date()) {
  function findById(id: number): OrderDTO | undefined {
    const row = db.query.orders
      .findFirst({ where: eq(orders.id, id), with: ORDER_WITH })
      .sync();
    return row ? toOrderDTO(row, db) : undefined;
  }

  function findByClientRequestId(clientRequestId: string): { order: OrderDTO; merged: boolean } | undefined {
    const row = db.select({ id: orders.id }).from(orders).where(eq(orders.clientRequestId, clientRequestId)).get();
    if (row) return { order: findById(row.id)!, merged: false };
    const m = db.select({ orderId: mergedRequests.orderId }).from(mergedRequests).where(eq(mergedRequests.clientRequestId, clientRequestId)).get();
    return m ? { order: findById(m.orderId)!, merged: true } : undefined;
  }

  /** Deletes the unpaid bill(s) built from an order's old items, so checkout makes a fresh one. */
  function dropOpenBills(tx: Pick<DB, 'select' | 'delete'>, orderId: number) {
    const linked = new Set<number>();
    for (const b of tx.select({ id: bills.id }).from(bills).where(eq(bills.orderId, orderId)).all()) linked.add(b.id);
    for (const b of tx.select({ id: billOrders.billId }).from(billOrders).where(eq(billOrders.orderId, orderId)).all()) linked.add(b.id);
    const billIds = [...linked];
    if (billIds.length === 0) return;
    tx.delete(billOrders).where(inArray(billOrders.billId, billIds)).run();
    tx.delete(bills).where(inArray(bills.id, billIds)).run();
  }

  /**
   * The unpaid order on a table that the kitchen has not started yet, if any: dishes added now are still in the same
   * stage, so they join it. Once the kitchen has started an order, new dishes become their own ticket (same table,
   * same bill) so they go through the kitchen on their own and the cooking order is never pulled back to "New".
   */
  function findMergeTarget(tx: Pick<DB, 'select'>, tableId: number): OrderDTO | undefined {
    const rows = tx
      .select({ id: orders.id })
      .from(orders)
      .where(and(eq(orders.tableId, tableId), ne(orders.status, 'CANCELLED')))
      .orderBy(desc(orders.id))
      .all();
    for (const r of rows) {
      const o = findById(r.id);
      if (o && o.paymentStatus === 'UNPAID' && o.status === 'NEW') return o;
    }
    return undefined;
  }

  const cookedLines = (orderId: number) => and(eq(orderItems.orderId, orderId), eq(orderItems.noKitchen, false));

  /**
   * After dishes moved or were added: the order stands at its least advanced dish. Once every dish is at the same
   * stage they are one ticket again, so the per-dish stages are dropped.
   */
  function settleStages(tx: Pick<DB, 'select' | 'update'>, orderId: number, at: Date) {
    const stages = tx.select({ stage: orderItems.stage }).from(orderItems).where(cookedLines(orderId)).all().flatMap((l) => (l.stage ? [l.stage] : []));
    if (stages.length === 0) return;
    const status = STAGE_ORDER.find((s) => stages.includes(s))!;
    if (stages.every((s) => s === status)) tx.update(orderItems).set({ stage: null }).where(eq(orderItems.orderId, orderId)).run();
    tx.update(orders).set({ status, updatedAt: at }).where(eq(orders.id, orderId)).run();
  }

  /** true once any payment was tried on the order (directly or through a bill that covers it). */
  function hasPaymentAttempt(tx: Pick<DB, 'select'>, orderId: number): boolean {
    const own = tx.select({ id: payments.id }).from(payments).where(eq(payments.orderId, orderId)).get();
    const viaBill = tx
      .select({ id: payments.id })
      .from(payments)
      .innerJoin(billOrders, eq(billOrders.billId, payments.billId))
      .where(eq(billOrders.orderId, orderId))
      .get();
    return !!own || !!viaBill;
  }

  /**
   * The packing order the cashier wants to add items to. It stays one order with one bill, even after the kitchen
   * has started it: the new dishes bring it back to "New", and the kitchen sees which ones are new.
   */
  function findAddOnTarget(tx: Pick<DB, 'select'>, orderId: number): OrderDTO {
    const o = findById(orderId);
    if (!o) throw notFound(`Order ${orderId} not found`);
    if (o.orderType !== 'TAKEAWAY') throw new AppError(400, 'VALIDATION_ERROR', 'Items can only be added this way to a packing order');
    if (o.status === 'CANCELLED') throw new AppError(409, 'ORDER_CANCELLED', `Order #${o.orderNumber} was cancelled. Make a new order.`);
    if (o.paymentStatus !== 'UNPAID' || hasPaymentAttempt(tx, o.id)) {
      throw new AppError(409, 'ORDER_HAS_PAYMENT', `Order #${o.orderNumber} already has a payment on it. Make a new order for the extra items.`);
    }
    return o;
  }

  /** A new ticket on a table makes any bill already made for its unpaid tickets out of date: drop it, checkout makes a fresh one. */
  function dropOpenTableBills(tx: Pick<DB, 'select' | 'delete'>, tableId: number) {
    const rows = tx.select({ id: orders.id }).from(orders).where(and(eq(orders.tableId, tableId), ne(orders.status, 'CANCELLED'))).all();
    for (const r of rows) {
      const o = findById(r.id);
      if (o && o.paymentStatus === 'UNPAID') dropOpenBills(tx, o.id);
    }
  }

  /**
   * Merge repeated lines for the same item (e.g. [{id:1,q:2},{id:1,q:1}] -> q:3) and cap quantities.
   * A packed line and an eat-in line of the same dish stay separate. Only dine-in orders can have packed lines.
   */
  type RawLine = { menuItemId: number; quantity: number; packed?: boolean };
  type MergedLine = { menuItemId: number; quantity: number; packed: boolean };
  function mergeQuantities(items: RawLine[], allowPacked = true): MergedLine[] {
    const merged = new Map<string, MergedLine>();
    for (const line of items) {
      const packed = allowPacked && line.packed === true;
      const key = `${line.menuItemId}:${packed ? 1 : 0}`;
      const have = merged.get(key);
      if (have) have.quantity += line.quantity;
      else merged.set(key, { menuItemId: line.menuItemId, quantity: line.quantity, packed });
    }
    for (const m of merged.values()) {
      if (m.quantity > MAX_QUANTITY_PER_LINE) {
        throw new AppError(400, 'VALIDATION_ERROR', `Quantity for item ${m.menuItemId} must be at most ${MAX_QUANTITY_PER_LINE}`);
      }
    }
    return [...merged.values()];
  }

  /** Looks the items up and prices them from the menu; refuses unknown or unavailable items. */
  function resolveLines(tx: Pick<DB, 'select'>, wanted: MergedLine[]) {
    const ids = [...new Set(wanted.map((w) => w.menuItemId))];
    const found = tx
      .select({
        id: menuItems.id,
        name: menuItems.name,
        pricePaise: menuItems.pricePaise,
        isAvailable: menuItems.isAvailable,
        noKitchen: menuCategories.noKitchen,
        categoryActive: menuCategories.isActive,
      })
      .from(menuItems)
      .innerJoin(menuCategories, eq(menuItems.categoryId, menuCategories.id))
      .where(inArray(menuItems.id, ids))
      .all();
    const byId = new Map(found.map((f) => [f.id, f]));

    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length > 0) {
      throw new AppError(400, 'ITEM_NOT_FOUND', 'Some items are no longer on the menu', { menuItemIds: missing });
    }
    const unavailable = found.filter((f) => !f.isAvailable || !f.categoryActive);
    if (unavailable.length > 0) {
      throw new AppError(409, 'ITEM_UNAVAILABLE', `Not available right now: ${unavailable.map((u) => u.name).join(', ')}`, {
        menuItemIds: unavailable.map((u) => u.id),
      });
    }

    return wanted.map(({ menuItemId: id, quantity, packed }) => {
      const item = byId.get(id)!;
      return { menuItemId: id, itemName: item.name, unitPricePaise: item.pricePaise, quantity, packed, noKitchen: item.noKitchen, lineTotalPaise: lineTotalPaise(item.pricePaise, quantity) };
    });
  }

  return {
    getById(id: number): OrderDTO {
      const order = findById(id);
      if (!order) throw notFound(`Order ${id} not found`);
      return order;
    },

    list(filter: { statuses?: OrderStatus[]; limit: number }): OrderDTO[] {
      const rows = db.query.orders
        .findMany({
          where: filter.statuses?.length ? inArray(orders.status, filter.statuses) : undefined,
          orderBy: [desc(orders.createdAt), desc(orders.id)],
          limit: filter.limit,
          with: ORDER_WITH,
        })
        .sync();
      return rows.map((r) => toOrderDTO(r, db));
    },

    /**
     * Moves an order to the next workflow status. The check and the write happen in one
     * synchronous transaction, and the UPDATE only matches if the status is still the one we
     * checked, so two screens pressing at once can never skip or repeat a step.
     * Only a real change emits 'order.updated' (and only after the transaction committed).
     */
    updateStatus(id: number, to: OrderStatus): UpdateStatusResult {
      const changed = db.transaction((tx) => {
        const row = tx
          .select({ status: orders.status, orderNumber: orders.orderNumber })
          .from(orders)
          .where(eq(orders.id, id))
          .get();
        if (!row) throw notFound(`Order ${id} not found`);

        // Dishes at different stages: the step applies only to the dishes that are ready for it.
        const lines = tx.select({ id: orderItems.id, stage: orderItems.stage }).from(orderItems).where(cookedLines(id)).all();
        if (row.status !== 'CANCELLED' && lines.some((l) => l.stage)) {
          const movable = lines.filter((l) => l.stage && STATUS_TRANSITIONS[l.stage].includes(to)).map((l) => l.id);
          if (movable.length > 0) {
            tx.update(orderItems).set({ stage: to as KitchenStage, kitchenDone: true }).where(inArray(orderItems.id, movable)).run();
            settleStages(tx, id, now());
            return true;
          }
          if (row.status === to || lines.some((l) => l.stage === to)) return false;
        }

        if (row.status === to) return false; // repeated request: nothing to do

        if (row.status === 'CANCELLED') {
          const what = to === 'READY' ? 'marked ready' : to === 'PREPARING' ? 'started' : 'served';
          throw new AppError(409, 'ORDER_CANCELLED', `Order #${row.orderNumber} was cancelled, so it can't be ${what}.`, { currentStatus: row.status, requestedStatus: to });
        }
        if (!STATUS_TRANSITIONS[row.status].includes(to)) {
          throw new AppError(
            409,
            'INVALID_TRANSITION',
            `Order #${row.orderNumber} is ${STATUS_LABELS[row.status]} and cannot be changed to ${STATUS_LABELS[to]}`,
            { currentStatus: row.status, requestedStatus: to },
          );
        }
        const result = tx
          .update(orders)
          .set({ status: to, updatedAt: now() })
          .where(and(eq(orders.id, id), eq(orders.status, row.status)))
          .run();
        if (result.changes !== 1) {
          throw new AppError(409, 'CONFLICT', 'The order was changed by someone else. Please try again.');
        }
        // Everything on the order at this point is now with the kitchen.
        tx.update(orderItems).set({ kitchenDone: true }).where(eq(orderItems.orderId, id)).run();
        return true;
      });

      const order = findById(id)!;
      if (changed) {
        events.emit('order.updated', order);
        if (to === 'READY') events.emit('order.alert', { kind: 'READY', order });
      }
      return { order, changed };
    },

    /**
     * Cancels an order that has not been paid and that the kitchen has not started. Once cooking
     * has begun the food is made, so it can no longer be cancelled. Paid orders are never
     * cancelled here - they are refunded instead.
     */
    cancel(id: number, reason: string): OrderDTO {
      const changed = db.transaction((tx) => {
        const order = findById(id);
        if (!order) throw notFound(`Order ${id} not found`);
        if (order.status === 'CANCELLED') return false;
        if (order.status !== 'NEW') {
          throw new AppError(409, 'ORDER_STARTED', `Order #${order.orderNumber} is already ${order.status === 'COMPLETED' ? 'served' : 'being prepared'}, so it can no longer be cancelled.`);
        }
        if (kitchenLines(order).some((i) => i.sentToKitchen)) {
          throw new AppError(409, 'ORDER_STARTED', `The kitchen has already taken part of order #${order.orderNumber}, so it can no longer be cancelled.`);
        }
        if (order.paymentStatus !== 'UNPAID' && order.paymentStatus !== 'FAILED') {
          throw new AppError(409, 'ORDER_HAS_PAYMENT', 'This order has a payment on it. Refund it from checkout instead of cancelling.');
        }
        tx.update(orders).set({ status: 'CANCELLED', cancelReason: reason, updatedAt: now() }).where(eq(orders.id, id)).run();
        // A bill made for this order must not linger (it would make the table look "printed" for the next customer).
        const billIds = [
          ...tx.select({ id: bills.id }).from(bills).where(eq(bills.orderId, id)).all().map((b) => b.id),
          ...tx.select({ id: billOrders.billId }).from(billOrders).where(eq(billOrders.orderId, id)).all().map((b) => b.id),
        ];
        const hasPayments = billIds.length > 0 && !!tx.select({ id: payments.id }).from(payments).where(inArray(payments.billId, billIds)).get();
        if (!hasPayments) dropOpenBills(tx, id);
        return true;
      });
      const order = findById(id)!;
      if (changed) {
        events.emit('order.updated', order);
        if (needsKitchen(order)) events.emit('order.alert', { kind: 'CANCELLED', order });
      }
      return order;
    },

    /**
     * Replaces the items of an order that is still NEW and has no payment on it. Any unpaid bill
     * made from the old items is thrown away (checkout makes a fresh one), so a stale total can
     * never be charged.
     */
    replaceItems(id: number, input: ReplaceOrderItemsInput): OrderDTO {
      db.transaction((tx) => {
        const order = findById(id);
        if (!order) throw notFound(`Order ${id} not found`);
        if (order.status !== 'NEW') {
          throw new AppError(409, 'ORDER_LOCKED', 'The kitchen has started this order, so its items can no longer be changed. Cancel it or add a new order.');
        }
        if (order.items.some((i) => i.sentToKitchen)) {
          throw new AppError(409, 'ORDER_LOCKED', 'The kitchen has already taken part of this order, so its items can no longer be changed. Cancel it or add a new order.');
        }
        if (order.paymentStatus !== 'UNPAID' || hasPaymentAttempt(tx, id)) {
          throw new AppError(409, 'ORDER_HAS_PAYMENT', 'This order already has a payment attempt, so its items cannot be changed. Cancel it and enter a new order.');
        }
        dropOpenBills(tx, id);

        const lines = resolveLines(tx, mergeQuantities(input.items, order.orderType === 'DINE_IN'));
        const at = now();
        tx.delete(orderItems).where(eq(orderItems.orderId, id)).run();
        tx.insert(orderItems).values(lines.map((l) => ({ ...l, orderId: id, createdAt: at }))).run();
        // Nothing to cook: the order is handed over at the counter, so it skips the kitchen entirely.
        const allReady = lines.every((l) => l.noKitchen);
        tx.update(orders)
          .set({ subtotalPaise: subtotalPaise(lines), ...(allReady ? { status: 'COMPLETED' as const } : {}), ...(input.notes !== undefined ? { notes: input.notes ?? null } : {}), updatedAt: at })
          .where(eq(orders.id, id))
          .run();
      });
      const order = findById(id)!;
      events.emit('order.updated', order);
      if (needsKitchen(order)) events.emit('order.alert', { kind: 'CHANGED', order });
      return order;
    },

    /**
     * Creates an order. Prices and names always come from the database, never from
     * the browser, so a tampered request cannot change what the customer pays.
     */
    create(input: CreateOrderInput): CreateOrderResult {
      const existing = findByClientRequestId(input.clientRequestId);
      if (existing) return { order: existing.order, duplicate: true, merged: existing.merged };

      const quantities = mergeQuantities(input.items, input.orderType === 'DINE_IN');

      // better-sqlite3 transactions are synchronous, so nothing else can write between
      // reading the last order number and inserting the new one.
      const { orderId, merged, addedToCook } = db.transaction((tx) => {
        const lines = resolveLines(tx, quantities);

        const createdAt = now();
        const prefix = orderNumberPrefix(createdAt);
        const last = tx
          .select({ orderNumber: orders.orderNumber })
          .from(orders)
          .where(like(orders.orderNumber, `${prefix}-%`))
          .orderBy(desc(orders.orderNumber))
          .limit(1)
          .get();
        const sequence = (last ? parseSequence(last.orderNumber) : 0) + 1;

        let tableId: number | null = null;
        let tableNumber: string | null = null;
        if (input.orderType === 'DINE_IN') {
          if (input.tableId) {
            const table = tx.select().from(diningTables).where(eq(diningTables.id, input.tableId)).get();
            if (!table) {
              throw new AppError(400, 'INVALID_TABLE', `Table ${input.tableId} does not exist`);
            }
            if (!table.isActive) {
              throw new AppError(400, 'TABLE_INACTIVE', `Table "${table.name}" is inactive`);
            }
            if (table.partyHostId !== null && table.partyHostId !== table.id) {
              throw new AppError(409, 'TABLE_IN_PARTY', `Table "${table.name}" is part of a party booking. Add the order to the ${table.area} party instead.`);
            }
            tableId = table.id;
            tableNumber = table.partyHostId === table.id ? (table.area ?? table.name) : table.name;
          } else if (input.tableNumber) {
            const table = tx
              .select()
              .from(diningTables)
              .where(and(sql`lower(${diningTables.name}) = lower(${input.tableNumber})`, eq(diningTables.isActive, true)))
              .get();
            if (table && table.partyHostId !== null && table.partyHostId !== table.id) {
              throw new AppError(409, 'TABLE_IN_PARTY', `Table "${table.name}" is part of a party booking. Add the order to the ${table.area} party instead.`);
            }
            if (table) {
              tableId = table.id;
              tableNumber = table.partyHostId === table.id ? (table.area ?? table.name) : table.name;
            } else {
              tableNumber = input.tableNumber;
            }
          }
        }

        if (input.orderType === 'DINE_IN' && !tableNumber) {
          throw new AppError(400, 'TABLE_REQUIRED', 'Choose a table for a dine-in order');
        }

        // A table whose unpaid order the kitchen has not started yet gets these items added to it (same stage, so
        // together). If the kitchen has already started it, the new items become their own ticket on the same
        // table and bill, and go through the kitchen on their own.
        // An order of only ready-made items (cold drinks, cakes...) never goes to the kitchen: it is created as served.
        const allReady = lines.every((l) => l.noKitchen);
        const target = input.addToOrderId
          ? findAddOnTarget(tx, input.addToOrderId)
          : tableId !== null && !allReady
            ? findMergeTarget(tx, tableId)
            : undefined;
        if (target) {
          dropOpenBills(tx, target.id);
          // Dishes already on the order stay at their stage; only the new ones start at "New".
          if (!allReady) {
            tx.update(orderItems).set({ stage: target.status as KitchenStage }).where(and(cookedLines(target.id), isNull(orderItems.stage))).run();
          }
          for (const line of lines) {
            const stage = line.noKitchen ? null : ('NEW' as const);
            const open = tx
              .select()
              .from(orderItems)
              .where(and(eq(orderItems.orderId, target.id), eq(orderItems.menuItemId, line.menuItemId), eq(orderItems.kitchenDone, false), eq(orderItems.packed, line.packed)))
              .get();
            if (open) {
              const quantity = open.quantity + line.quantity;
              if (quantity > MAX_QUANTITY_PER_LINE) {
                throw new AppError(400, 'VALIDATION_ERROR', `Quantity for ${line.itemName} must be at most ${MAX_QUANTITY_PER_LINE}`);
              }
              tx.update(orderItems).set({ quantity, lineTotalPaise: lineTotalPaise(open.unitPricePaise, quantity) }).where(eq(orderItems.id, open.id)).run();
            } else {
              tx.insert(orderItems).values({ ...line, stage, orderId: target.id, createdAt }).run();
            }
          }
          const all = tx.select({ total: orderItems.lineTotalPaise }).from(orderItems).where(eq(orderItems.orderId, target.id)).all();
          const note = [target.notes, input.notes].filter(Boolean).join(' | ').slice(0, 500) || null;
          tx.update(orders)
            .set({
              // Only dishes to cook bring the order back to the kitchen; ready-made add-ons leave it where it is.
              ...(allReady ? {} : { status: 'NEW' as const }),
              notes: note,
              ...(input.customerName ? { customerName: input.customerName } : {}),
              ...(input.customerPhone ? { customerPhone: input.customerPhone } : {}),
              subtotalPaise: all.reduce((n, r) => n + r.total, 0),
              updatedAt: createdAt,
            })
            .where(eq(orders.id, target.id))
            .run();
          if (!allReady) settleStages(tx, target.id, createdAt);
          tx.insert(mergedRequests).values({ clientRequestId: input.clientRequestId, orderId: target.id, createdAt }).run();
          return { orderId: target.id, merged: true, addedToCook: !allReady };
        }
        if (tableId !== null) dropOpenTableBills(tx, tableId);

        const order = tx
          .insert(orders)
          .values({
            orderNumber: formatOrderNumber(createdAt, sequence),
            clientRequestId: input.clientRequestId,
            orderType: input.orderType,
            tableId,
            tableNumber,
            notes: input.notes ?? null,
            customerName: input.customerName ?? null,
            customerPhone: input.customerPhone ?? null,
            status: allReady ? 'COMPLETED' : 'NEW',
            subtotalPaise: subtotalPaise(lines),
            createdAt,
            updatedAt: createdAt,
          })
          .returning({ id: orders.id })
          .get();

        tx.insert(orderItems)
          .values(lines.map((l) => ({ ...l, orderId: order.id, createdAt })))
          .run();
        return { orderId: order.id, merged: false, addedToCook: !allReady };
      });

      const order = findById(orderId)!;
      events.emit(merged ? 'order.updated' : 'order.created', order);
      if (addedToCook) events.emit('order.alert', { kind: merged ? 'ITEMS_ADDED' : 'NEW_ORDER', order });
      return { order, duplicate: false, merged };
    },
  };
}

export type OrderService = ReturnType<typeof createOrderService>;

