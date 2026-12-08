import { describe, expect, it } from 'vitest';
import type { TableTileDTO } from '../api/types';
import { groupByArea, mergeParties } from './tables';

const tile = (id: number, area: string | null, partyHostId: number | null = null) => ({ id, name: `T${id}`, capacity: 4, area, partyHostId }) as TableTileDTO;

describe('party bookings on the tables screen', () => {
  it('shows a booked area as one table with all its seats', () => {
    const shown = mergeParties([tile(1, null), tile(2, 'Hall', 2), tile(3, 'Hall', 2), tile(4, 'Garden')]);
    expect(shown.map((t) => t.name)).toEqual(['T1', 'Hall', 'T4']);
    expect(shown[1]).toMatchObject({ id: 2, capacity: 8, partyTables: ['T2', 'T3'] });
  });

  it('groups tables by area, with unassigned tables first', () => {
    const groups = groupByArea([tile(1, 'Hall'), tile(2, null), tile(3, 'hall')]);
    expect(groups.map((g) => [g.area, g.tiles.map((t) => t.id)])).toEqual([[null, [2]], ['Hall', [1, 3]]]);
  });
});
