import { useLayoutEffect, useRef } from 'react';

/**
 * Animates a party booking on the tables screen: the area's tables push together into one big hall, and pull apart
 * again when the booking ends. Cards are found by their data-table-id inside the returned ref's element.
 */
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
type Cards = Map<number, { el: HTMLElement; box: Box }>;

const EASE = 'cubic-bezier(0.65, 0, 0.25, 1)';
const SPRING = 'cubic-bezier(0.34, 1.35, 0.64, 1)';
const GATHER_MS = 700;
const STAGGER_MS = 60;
const GROW_MS = 650;

const centre = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
/** Moves (and resizes) a card sitting at `from` so that it covers `to`. */
const onto = (from: Box, to: Box) => `translate(${centre(to).x - centre(from).x}px, ${centre(to).y - centre(from).y}px) scale(${to.w / from.w}, ${to.h / from.h})`;
const place = (b: Box) => ({ left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });

/**
 * The tables pushed together, edge to edge, around the middle of the party card: the shape of the big hall.
 * Two tables sit side by side, more make two or more rows.
 */
function cluster(sizes: Box[], around: Box): { cells: Box[]; hall: Box } {
  const n = sizes.length;
  const cols = n <= 2 ? n : Math.ceil(n / Math.max(2, Math.round(Math.sqrt(n / 2))));
  const rows = Math.ceil(n / cols);
  const w = Math.min(sizes[0].w, (around.w * 1.1) / cols);
  const h = Math.min(sizes[0].h, w * 0.85);
  const hall = { x: centre(around).x - (cols * w) / 2, y: Math.max(0, centre(around).y - (rows * h) / 2), w: cols * w, h: rows * h };
  const cells = sizes.map((_, i) => {
    const row = Math.floor(i / cols);
    const inRow = row === rows - 1 ? n - row * cols : cols;
    // A shorter last row stretches, so the hall has no hole in it.
    const cw = hall.w / inRow;
    return { x: hall.x + (i - row * cols) * cw, y: hall.y + row * h, w: cw, h };
  });
  return { cells, hall };
}

/** The hall floor: the single shape the pushed-together tables turn into. */
function floor(root: HTMLElement): HTMLDivElement {
  const el = document.createElement('div');
  el.setAttribute('aria-hidden', 'true');
  Object.assign(el.style, {
    position: 'absolute',
    boxSizing: 'border-box',
    border: '3px solid #ff8548',
    borderRadius: '24px',
    background: '#ffede3',
    boxShadow: '0 18px 40px rgba(255,133,72,0.28)',
    pointerEvents: 'none',
    zIndex: '25',
  });
  root.appendChild(el);
  return el;
}

const removeWhenDone = (anim: Animation, el: Element) => {
  anim.onfinish = anim.oncancel = () => el.remove();
};

const BLUR_MS = 240;
const SHARP = { filter: 'blur(0px)', opacity: 1 };
// Soft and faint: a box being stretched must not show stretched lettering.
const SOFT = { filter: 'blur(12px)', opacity: 0.12 };

/** Booking: the tables slide together until they touch, fuse into one floor, and that becomes the party card. */
function merge(root: HTMLElement, gone: Cards, target: { el: HTMLElement; box: Box }) {
  const parts = [...gone.values()];
  if (parts.length === 0) return;
  const { cells, hall } = cluster(
    parts.map((p) => p.box),
    target.box,
  );
  const gathered = GATHER_MS + (parts.length - 1) * STAGGER_MS;
  const total = gathered + GROW_MS;

  parts.forEach(({ el, box }, i) => {
    const ghost = el.cloneNode(true) as HTMLElement;
    ghost.removeAttribute('data-table-id');
    ghost.setAttribute('aria-hidden', 'true');
    Object.assign(ghost.style, { ...place(box), position: 'absolute', margin: '0', pointerEvents: 'none', zIndex: '20', transition: 'none' });
    root.appendChild(ghost);
    for (const child of ghost.children) child.animate([SHARP, SOFT], { duration: BLUR_MS, easing: 'ease-in', fill: 'forwards' });
    const arrive = (GATHER_MS + i * STAGGER_MS) / total;
    removeWhenDone(
      ghost.animate(
        [
          { transform: 'none', borderRadius: '24px', opacity: 1, offset: 0, easing: EASE },
          { transform: onto(box, cells[i]), borderRadius: '4px', opacity: 1, offset: arrive },
          { transform: onto(box, cells[i]), borderRadius: '4px', opacity: 1, offset: gathered / total },
          { transform: onto(box, cells[i]), borderRadius: '4px', opacity: 0, offset: (gathered + 220) / total },
          { transform: onto(box, cells[i]), borderRadius: '4px', opacity: 0, offset: 1 },
        ],
        { duration: total, delay: BLUR_MS, fill: 'both' },
      ),
      ghost,
    );
  });

  const slab = floor(root);
  removeWhenDone(
    slab.animate(
      [
        { ...place(hall), opacity: 0, offset: 0 },
        { ...place(hall), opacity: 1, offset: 0.3, easing: SPRING },
        { ...place(target.box), opacity: 1, offset: 0.8 },
        { ...place(target.box), opacity: 0, offset: 1 },
      ],
      { duration: GROW_MS + 200, delay: BLUR_MS + gathered, fill: 'both' },
    ),
    slab,
  );
  target.el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250, delay: BLUR_MS + total - 80, fill: 'backwards' });
}

/** The booking ended: the hall breaks back into tables pressed together, which then pull apart to their places. */
function split(root: HTMLElement, cards: Cards, ids: number[], hallCard: Box) {
  const parts = ids.flatMap((id) => cards.get(id) ?? []);
  if (parts.length === 0) return;
  const { cells, hall } = cluster(
    parts.map((p) => p.box),
    hallCard,
  );
  const BREAK_MS = 500;
  const total = BREAK_MS + 250 + GATHER_MS + (parts.length - 1) * STAGGER_MS;

  const slab = floor(root);
  removeWhenDone(
    slab.animate(
      [
        { ...place(hallCard), opacity: 1, easing: EASE },
        { ...place(hall), opacity: 1, offset: 0.65 },
        { ...place(hall), opacity: 0 },
      ],
      { duration: BREAK_MS + 200, fill: 'both' },
    ),
    slab,
  );

  parts.forEach(({ el, box }, i) => {
    const shown = BREAK_MS / total;
    const leave = (BREAK_MS + 250 + i * STAGGER_MS) / total;
    el.animate(
      [
        { transform: onto(box, cells[i]), borderRadius: '4px', opacity: 0, offset: 0 },
        { transform: onto(box, cells[i]), borderRadius: '4px', opacity: 0, offset: shown * 0.7 },
        { transform: onto(box, cells[i]), borderRadius: '4px', opacity: 1, offset: shown },
        { transform: onto(box, cells[i]), borderRadius: '4px', opacity: 1, offset: leave, easing: SPRING },
        { transform: 'none', opacity: 1, offset: Math.min(1, leave + GATHER_MS / total) },
        { transform: 'none', opacity: 1, offset: 1 },
      ],
      { duration: total, fill: 'backwards' },
    );
    const arrived = BREAK_MS + 250 + i * STAGGER_MS + GATHER_MS * 0.8;
    for (const child of el.children) {
      child.animate([SOFT, { ...SOFT, offset: arrived / (arrived + BLUR_MS) }, SHARP], { duration: arrived + BLUR_MS, fill: 'backwards' });
    }
  });
}

export function usePartyAnimation(partyIds: number[]) {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef<{ cards: Cards; parties: Set<number> } | null>(null);

  // Runs after every render, so the positions from just before a change are always at hand.
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) {
      last.current = null;
      return;
    }
    const origin = root.getBoundingClientRect();
    const cards: Cards = new Map();
    for (const el of root.querySelectorAll<HTMLElement>('[data-table-id]')) {
      // offset* ignores running animations and hover lifts, so the stored positions stay true.
      let x = 0;
      let y = 0;
      for (let node: HTMLElement | null = el; node && node !== root; node = node.offsetParent as HTMLElement | null) {
        x += node.offsetLeft;
        y += node.offsetTop;
      }
      if (origin.width > 0) cards.set(Number(el.dataset.tableId), { el, box: { x, y, w: el.offsetWidth, h: el.offsetHeight } });
    }
    const parties = new Set(partyIds);
    const before = last.current;
    last.current = { cards, parties };

    if (!before || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || !root.animate) return;
    const booked = partyIds.filter((id) => !before.parties.has(id));
    const ended = [...before.parties].filter((id) => !parties.has(id));
    if (booked.length === 0 && ended.length === 0) return;

    for (const host of booked) {
      const target = cards.get(host);
      if (!target) continue;
      const gone: Cards = new Map([...before.cards].filter(([id]) => id === host || !cards.has(id)));
      merge(root, gone, target);
    }
    for (const host of ended) {
      const origin = before.cards.get(host);
      if (!origin) continue;
      split(root, cards, [host, ...[...cards.keys()].filter((id) => !before.cards.has(id))], origin.box);
    }
    // Everything else slides to its new spot instead of jumping.
    for (const [id, card] of cards) {
      const was = before.cards.get(id);
      if (!was || booked.includes(id) || ended.includes(id) || (was.box.x === card.box.x && was.box.y === card.box.y)) continue;
      card.el.animate([{ transform: `translate(${was.box.x - card.box.x}px, ${was.box.y - card.box.y}px)` }, { transform: 'none' }], { duration: 550, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
    }
  });

  return ref;
}
