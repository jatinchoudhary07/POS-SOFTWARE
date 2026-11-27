import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { menuItems } from '../src/db/schema';
import { dayKey } from '../src/services/analyticsService';
import { requestId, setupTestApp } from './helpers';

describe('sales figures for a table bill that covers several tickets', () => {
  it('counts the ready-made items and dishes of every ticket, not only the first', async () => {
    const ctx = setupTestApp();
    const tikka = ctx.db.select().from(menuItems).where(eq(menuItems.name, 'Paneer Tikka')).get()!.id; // 24000
    const cat = (await ctx.api.post('/api/menu/categories').send({ name: 'Ready-made', noKitchen: true })).body.category;
    const coke = (await ctx.api.post('/api/menu/items').send({ categoryId: cat.id, name: 'Coke (Can)', pricePaise: 3000, isVeg: true })).body.item.id;
    const table = (await ctx.api.post('/api/tables').send({ name: 'R1' })).body.table.id;
    const place = async (menuItemId: number) =>
      (await ctx.api.post('/api/orders').send({ clientRequestId: requestId(), orderType: 'DINE_IN', tableId: table, items: [{ menuItemId, quantity: 1 }] }).expect(201)).body.order;
    // The kitchen takes the first ticket, so each later one stays a ticket of its own.
    const first = await place(tikka);
    await ctx.api.patch(`/api/orders/${first.id}/status`).send({ status: 'PREPARING' }).expect(200);
    const second = await place(coke);
    expect(second.id).not.toBe(first.id);
    const bill = (await ctx.api.post(`/api/tables/${table}/bill`).send({ discount: { type: 'AMOUNT', paise: 1000, reason: 'Regular' } }).expect(200)).body.bill;
    await ctx.api.post(`/api/tables/${table}/payments`).send({ method: 'CASH', idempotencyKey: requestId(), expectedTotalPaise: bill.totalPaise, tenderedPaise: bill.totalPaise }).expect(201);

    const key = dayKey(new Date());
    const d = (await ctx.api.get(`/api/reports/analytics?from=${key}&to=${key}`).expect(200)).body.analytics;
    expect(d.readyMade).toMatchObject({ quantity: 1, revenuePaise: 3000, orderCount: 1 });
    expect(d.totals.itemsSold).toBe(1);
    expect(d.totals.discountPaise).toBe(1000); // once, not once per ticket

    const rows = (await ctx.api.get(`/api/reports/history?from=${key}&to=${key}`).expect(200)).body.rows;
    // The row that shows the whole bill says how much of that whole bill is ready-made.
    expect(rows.find((r: any) => r.id === first.id)).toMatchObject({ totalPaise: bill.totalPaise, readyMadePaise: 3000 });
  });
});
