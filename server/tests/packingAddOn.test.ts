import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { menuItems } from '../src/db/schema';
import { requestId, setupTestApp } from './helpers';

const setup = () => {
  const ctx = setupTestApp();
  const find = (name: string) => ctx.db.select().from(menuItems).where(eq(menuItems.name, name)).get()!.id;
  const tikka = find('Paneer Tikka');
  const R = ctx.as('RECEPTION');
  const K = ctx.as('KITCHEN');
  const send = (body: Record<string, unknown>) => R.post('/api/orders').send({ clientRequestId: requestId(), orderType: 'TAKEAWAY', ...body });
  const one = [{ menuItemId: tikka, quantity: 1 }];
  return { ctx, tikka, R, K, send, one };
};

describe('adding items to a packing order that was already sent', () => {
  it('stays one order and one bill, and the kitchen sees which dishes are new', async () => {
    const { R, K, send, one } = setup();
    const first = (await send({ items: one }).expect(201)).body.order;
    await K.patch(`/api/orders/${first.id}/status`).send({ status: 'PREPARING' }).expect(200);
    await K.patch(`/api/orders/${first.id}/status`).send({ status: 'READY' }).expect(200);
    await R.post(`/api/orders/${first.id}/bill`).send({}).expect(200); // a bill printed before the add-on

    const added = (await send({ addToOrderId: first.id, items: one }).expect(201)).body;
    expect(added.merged).toBe(true);
    expect(added.order.id).toBe(first.id);
    expect(added.order.status).toBe('NEW');
    expect(added.order.subtotalPaise).toBe(48000);
    expect(added.order.items.map((i: any) => i.stage)).toEqual(['READY', 'NEW']); // the cooked dish stays ready
    const seen = (await K.get('/api/kitchen/orders').expect(200)).body.orders;
    expect(seen).toHaveLength(1);
    expect(seen[0].items.map((i: any) => i.stage)).toEqual(['READY', 'NEW']);
    expect((await R.post(`/api/orders/${first.id}/bill`).send({}).expect(200)).body.bill.subtotalPaise).toBe(48000);

    // food already made: the whole order can no longer be cancelled
    await R.post(`/api/orders/${first.id}/cancel`).send({ reason: 'changed mind' }).expect(409);
  });

  it('each dish moves from where it is, and they join up at the same stage', async () => {
    const { K, send, one } = setup();
    const first = (await send({ items: one }).expect(201)).body.order;
    const move = async (status: string) => (await K.patch(`/api/orders/${first.id}/status`).send({ status }).expect(200)).body;
    await move('PREPARING');
    const added = (await send({ addToOrderId: first.id, items: one }).expect(201)).body.order;
    expect(added.items.map((i: any) => i.stage)).toEqual(['PREPARING', 'NEW']);

    // the old dish gets ready while the new one still waits
    let { order } = await move('READY');
    expect(order.items.map((i: any) => i.stage)).toEqual(['READY', 'NEW']);
    expect(order.status).toBe('NEW');
    expect((await move('READY')).changed).toBe(false); // a double tap does nothing

    ({ order } = await move('PREPARING'));
    expect(order.items.map((i: any) => i.stage)).toEqual(['READY', 'PREPARING']);
    ({ order } = await move('READY'));
    expect(order.status).toBe('READY');
    expect(order.items.map((i: any) => i.stage)).toEqual([undefined, undefined]); // one ticket again
  });

  it('dishes added while still new stay together', async () => {
    const { send, one } = setup();
    const first = (await send({ items: one }).expect(201)).body.order;
    const { order } = (await send({ addToOrderId: first.id, items: one }).expect(201)).body;
    expect(order.items.map((i: any) => [i.quantity, i.stage])).toEqual([[2, undefined]]);
  });

  it('a retried request never adds the items twice', async () => {
    const { send, one } = setup();
    const first = (await send({ items: one }).expect(201)).body.order;
    const clientRequestId = requestId();
    await send({ clientRequestId, addToOrderId: first.id, items: one }).expect(201);
    const again = (await send({ clientRequestId, addToOrderId: first.id, items: one }).expect(200)).body;
    expect(again.duplicate).toBe(true);
    expect(again.order.subtotalPaise).toBe(48000);
  });

  it('ready-made add-ons are billed without sending the order back to the kitchen', async () => {
    const { ctx, K, send, one } = setup();
    const cat = (await ctx.api.post('/api/menu/categories').send({ name: 'Ready-made', noKitchen: true }).expect(201)).body.category;
    const drink = (await ctx.api.post('/api/menu/items').send({ categoryId: cat.id, name: 'Coke (Can)', pricePaise: 3000, isVeg: true }).expect(201)).body.item.id;
    const first = (await send({ items: one }).expect(201)).body.order;
    await K.patch(`/api/orders/${first.id}/status`).send({ status: 'PREPARING' }).expect(200);
    const { order } = (await send({ addToOrderId: first.id, items: [{ menuItemId: drink, quantity: 1 }] }).expect(201)).body;
    expect(order.status).toBe('PREPARING');
    expect(order.subtotalPaise).toBe(27000);
  });

  it('is refused for paid, cancelled or dine-in orders', async () => {
    const { R, send, one } = setup();
    const paid = (await send({ items: one }).expect(201)).body.order;
    const bill = (await R.post(`/api/orders/${paid.id}/bill`).send({}).expect(200)).body.bill;
    await R.post(`/api/orders/${paid.id}/payments`).send({ method: 'CASH', tenderedPaise: bill.totalPaise, expectedTotalPaise: bill.totalPaise, idempotencyKey: requestId() }).expect(201);
    expect((await send({ addToOrderId: paid.id, items: one }).expect(409)).body.error.code).toBe('ORDER_HAS_PAYMENT');

    const cancelled = (await send({ items: one }).expect(201)).body.order;
    await R.post(`/api/orders/${cancelled.id}/cancel`).send({ reason: 'changed mind' }).expect(200);
    await send({ addToOrderId: cancelled.id, items: one }).expect(409);

    const dineIn = (await send({ orderType: 'DINE_IN', tableNumber: '1', items: one }).expect(201)).body.order;
    await send({ addToOrderId: dineIn.id, items: one }).expect(400);
  });
});
