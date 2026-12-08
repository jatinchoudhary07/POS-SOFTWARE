import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { menuItems } from '../src/db/schema';
import { requestId, setupTestApp } from './helpers';

const setup = async () => {
  const ctx = setupTestApp();
  const tikka = ctx.db.select().from(menuItems).where(eq(menuItems.name, 'Paneer Tikka')).get()!.id;
  const R = ctx.as('RECEPTION');
  const make = async (name: string, area: string | null) => (await ctx.api.post('/api/tables').send({ name, area, capacity: 4 }).expect(201)).body.table.id as number;
  const h1 = await make('H1', 'Hall');
  const h2 = await make('H2', 'Hall');
  const g1 = await make('G1', 'Garden');
  const order = (tableId: number) => R.post('/api/orders').send({ clientRequestId: requestId(), orderType: 'DINE_IN', tableId, items: [{ menuItemId: tikka, quantity: 1 }] });
  const book = (area = 'Hall') => R.post('/api/tables/party').send({ area, partyName: 'Anniversary' });
  const tiles = async () => (await R.get('/api/tables/overview').expect(200)).body.tables as any[];
  return { ctx, R, h1, h2, g1, order, book, tiles };
};

describe('booking a whole area for a party', () => {
  it('makes its tables act as one, with one bill, until the table is cleared', async () => {
    const { ctx, R, h1, h2, order, book, tiles } = await setup();
    await book('hall').expect(201); // area names are not case sensitive
    expect((await tiles()).filter((t) => t.partyHostId === h1).map((t) => t.id)).toEqual([h1, h2]);

    expect((await order(h2).expect(409)).body.error.code).toBe('TABLE_IN_PARTY');
    const first = (await order(h1).expect(201)).body.order;
    expect(first.tableNumber).toBe('Hall'); // the kitchen sees where to take it
    expect((await R.get(`/api/tables/${h1}`).expect(200)).body.table.name).toBe('Hall');
    expect((await R.post(`/api/tables/${h1}/end-party`).expect(409)).body.error.code).toBe('PARTY_RUNNING');

    await ctx.api.patch(`/api/orders/${first.id}/status`).send({ status: 'PREPARING' }).expect(200);
    await ctx.api.patch(`/api/orders/${first.id}/status`).send({ status: 'READY' }).expect(200);
    const bill = (await R.post(`/api/tables/${h1}/bill`).send({}).expect(200)).body.bill;
    await R.post(`/api/tables/${h1}/payments`).send({ method: 'CASH', tenderedPaise: bill.totalPaise, expectedTotalPaise: bill.totalPaise, idempotencyKey: requestId() }).expect(201);
    await R.post(`/api/tables/${h1}/clear`).expect(200);
    expect((await tiles()).every((t) => t.partyHostId === null && t.partyName === null)).toBe(true);
    await order(h2).expect(201);
  });

  it('needs every table in the area to be free', async () => {
    const { h2, order, book } = await setup();
    await order(h2).expect(201);
    expect((await book().expect(409)).body.error.message).toContain('H2');
  });

  it('blocks moving, re-booking and editing while booked, and can be cancelled before ordering', async () => {
    const { ctx, R, h1, h2, g1, order, book, tiles } = await setup();
    await book().expect(201);
    await book().expect(409);
    await order(g1).expect(201);
    expect((await R.post(`/api/tables/${g1}/move`).send({ toTableId: h2 }).expect(409)).body.error.code).toBe('TABLE_IN_PARTY');
    await ctx.api.patch(`/api/tables/${h2}`).send({ isActive: false }).expect(409);
    await ctx.api.patch(`/api/tables/${h2}`).send({ area: 'Garden' }).expect(409);
    await R.post(`/api/tables/${h1}/end-party`).expect(200);
    expect((await tiles()).every((t) => t.partyHostId === null)).toBe(true);
  });
});
