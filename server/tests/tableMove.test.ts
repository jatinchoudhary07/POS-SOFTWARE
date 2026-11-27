import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { menuItems } from '../src/db/schema';
import { requestId, setupTestApp } from './helpers';

const setup = async () => {
  const ctx = setupTestApp();
  const tikka = ctx.db.select().from(menuItems).where(eq(menuItems.name, 'Paneer Tikka')).get()!.id; // 24000
  const R = ctx.as('RECEPTION');
  const table = async (name: string) => (await ctx.api.post('/api/tables').send({ name }).expect(201)).body.table.id as number;
  const place = async (tableId: number) =>
    (await R.post('/api/orders').send({ clientRequestId: requestId(), orderType: 'DINE_IN', tableId, items: [{ menuItemId: tikka, quantity: 1 }] }).expect(201)).body.order;
  const tile = async (id: number) => (await R.get('/api/tables/overview').expect(200)).body.tables.find((t: any) => t.id === id);
  return { ctx, R, table, place, tile, a: await table('M1'), b: await table('M2') };
};

describe('changing tables', () => {
  it('moves the orders and the bill, discount included, and frees the old table', async () => {
    const { R, place, tile, a, b } = await setup();
    const order = await place(a);
    await R.post(`/api/tables/${a}/bill`).send({ discount: { type: 'AMOUNT', paise: 4000, reason: 'Regular' } }).expect(200);

    await R.post(`/api/tables/${a}/move`).send({ toTableId: b }).expect(200);

    expect((await tile(a)).status).toBe('AVAILABLE');
    expect(await tile(b)).toMatchObject({ status: 'OCCUPIED', runningTotalPaise: 20000 });
    const checkout = (await R.get(`/api/tables/${b}/checkout`).expect(200)).body;
    expect(checkout.orders.map((o: any) => [o.id, o.tableNumber])).toEqual([[order.id, 'M2']]);
    expect(checkout.bill.discount.paise).toBe(4000);
    await R.post(`/api/tables/${b}/payments`).send({ method: 'CASH', idempotencyKey: requestId(), expectedTotalPaise: 20000, tenderedPaise: 20000 }).expect(201);
    expect((await tile(b)).tableStatus).toBe('PAID');
  });

  it('shows the kitchen the new table, and later dishes join the moved order', async () => {
    const { ctx, R, place, a, b } = await setup();
    const order = await place(a);
    await R.post(`/api/tables/${a}/move`).send({ toTableId: b }).expect(200);
    const seen = (await ctx.as('KITCHEN').get('/api/kitchen/orders').expect(200)).body.orders;
    expect(seen.map((o: any) => o.tableNumber)).toEqual(['M2']);
    expect((await place(b)).id).toBe(order.id);
  });

  it('never mixes two parties, and refuses moves that make no sense', async () => {
    const { ctx, R, place, tile, a, b, table } = await setup();
    const empty = await table('M3');
    await place(a);
    await place(b);
    expect((await R.post(`/api/tables/${a}/move`).send({ toTableId: b }).expect(409)).body.error.code).toBe('TABLE_OCCUPIED');
    expect((await tile(a)).status).toBe('OCCUPIED'); // nothing changed
    await R.post(`/api/tables/${a}/move`).send({ toTableId: a }).expect(400);
    await R.post(`/api/tables/${a}/move`).send({ toTableId: 9999 }).expect(404);
    await R.post(`/api/tables/${empty}/move`).send({ toTableId: await table('M4') }).expect(409);
    await ctx.as('KITCHEN').post(`/api/tables/${a}/move`).send({ toTableId: empty }).expect(403);
    await ctx.anon.post(`/api/tables/${a}/move`).send({ toTableId: empty }).expect(401);
  });
});
