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
  const place = async (body: Record<string, unknown>) => (await R.post('/api/orders').send({ clientRequestId: requestId(), ...body }).expect(201)).body;
  // A "Ready-made" category with a drink in it, made the way the menu editor does.
  const makeDrink = async () => {
    const cat = (await ctx.api.post('/api/menu/categories').send({ name: 'Ready-made', noKitchen: true }).expect(201)).body.category;
    const item = (await ctx.api.post('/api/menu/items').send({ categoryId: cat.id, name: 'Coke (Can)', pricePaise: 3000, isVeg: true }).expect(201)).body.item;
    return { cat, drink: item.id as number };
  };
  return { ctx, tikka, R, K, place, makeDrink };
};

describe('ready-made categories (cold drinks, cakes...) skip the kitchen', () => {
  it('only the menu editor can make one, and its items show as ready-made on the menu', async () => {
    const { ctx, R, makeDrink } = setup();
    await R.post('/api/menu/categories').send({ name: 'X', noKitchen: true }).expect(403);
    const { cat, drink } = await makeDrink();
    expect(cat.noKitchen).toBe(true);
    const menu = (await R.get('/api/menu').expect(200)).body.categories;
    const ready = menu.find((c: any) => c.id === cat.id);
    expect(ready.noKitchen).toBe(true);
    expect(ready.items.find((i: any) => i.id === drink).noKitchen).toBe(true);
    expect(menu.find((c: any) => !c.noKitchen).items.every((i: any) => !i.noKitchen)).toBe(true);
    await ctx.api.patch(`/api/menu/categories/${cat.id}`).send({ noKitchen: false }).expect(200);
  });

  it('an order of only ready-made items is billed but never reaches the kitchen', async () => {
    const { R, K, place, makeDrink } = setup();
    const { drink } = await makeDrink();
    const { order } = await place({ orderType: 'TAKEAWAY', items: [{ menuItemId: drink, quantity: 2 }] });
    expect(order.status).toBe('COMPLETED'); // handed over at the counter
    expect(order.subtotalPaise).toBe(6000);
    expect((await K.get('/api/kitchen/orders').expect(200)).body.orders).toEqual([]);
    const bill = (await R.post(`/api/orders/${order.id}/bill`).send({}).expect(200)).body.bill;
    expect(bill.subtotalPaise).toBe(6000);
  });

  it('in a mixed order the kitchen sees only what it has to cook', async () => {
    const { tikka, K, place, makeDrink } = setup();
    const { drink } = await makeDrink();
    const { order } = await place({ orderType: 'TAKEAWAY', items: [{ menuItemId: tikka, quantity: 1 }, { menuItemId: drink, quantity: 3 }] });
    expect(order.status).toBe('NEW');
    expect(order.subtotalPaise).toBe(24000 + 9000); // the bill has both
    const seen = (await K.get('/api/kitchen/orders').expect(200)).body.orders;
    expect(seen).toHaveLength(1);
    expect(seen[0].items.map((i: any) => i.itemName)).toEqual(['Paneer Tikka']);
    expect(seen[0].itemCount).toBe(1);
  });
});
