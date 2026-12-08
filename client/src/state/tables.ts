import type { TableTileDTO } from '../api/types';

/**
 * An area booked for a party (hall, garden...) is shown and used as one table: the host table, named after the
 * area, with everyone's seats. The area's other tables are hidden until the booking ends.
 */
export function mergeParties(tiles: TableTileDTO[]): TableTileDTO[] {
  return tiles.flatMap((t) => {
    if (t.partyHostId == null) return [t];
    if (t.partyHostId !== t.id) return [];
    const members = tiles.filter((m) => m.partyHostId === t.id);
    const seats = members.reduce((n, m) => n + (m.capacity ?? 0), 0);
    return [{ ...t, name: t.area ?? t.name, capacity: seats || null, partyTables: members.map((m) => m.name) }];
  });
}

/** Tables without an area first, then each area in the order its first table appears. */
export function groupByArea(tiles: TableTileDTO[]): { area: string | null; tiles: TableTileDTO[] }[] {
  const groups = new Map<string, { area: string | null; tiles: TableTileDTO[] }>([['', { area: null, tiles: [] }]]);
  for (const t of tiles) {
    const key = t.area?.toLowerCase() ?? '';
    const group = groups.get(key);
    if (group) group.tiles.push(t);
    else groups.set(key, { area: t.area ?? null, tiles: [t] });
  }
  return [...groups.values()];
}
