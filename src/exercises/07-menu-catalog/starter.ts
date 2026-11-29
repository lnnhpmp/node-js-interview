/**
 * 🚧 INCOMPLETE. Implement the endpoints described in PROMPT.md.
 */
import { Router } from '../../shared/http.ts';

export interface MenuItem {
  id: string;
  venueId: string;
  name: string;
  category: string;
  priceCents: number;
  available: boolean;
  /** Display order within the venue (not unique!) */
  position: number;
}

export interface MenuRepository {
  listByVenue(venueId: string): Promise<MenuItem[]>;
  get(id: string): Promise<MenuItem | null>;
  save(item: MenuItem): Promise<void>;
  delete(id: string): Promise<void>;
}

export class InMemoryMenuRepository implements MenuRepository {
  private readonly items = new Map<string, MenuItem>();

  constructor(seed: MenuItem[] = seedMenu()) {
    for (const item of seed) this.items.set(item.id, { ...item });
  }

  async listByVenue(venueId: string): Promise<MenuItem[]> {
    return [...this.items.values()].filter((i) => i.venueId === venueId).map((i) => ({ ...i }));
  }
  async get(id: string): Promise<MenuItem | null> {
    const item = this.items.get(id);
    return item ? { ...item } : null;
  }
  async save(item: MenuItem): Promise<void> {
    this.items.set(item.id, { ...item });
  }
  async delete(id: string): Promise<void> {
    this.items.delete(id);
  }
}

export function seedMenu(): MenuItem[] {
  const rows: [string, string, number, boolean, number][] = [
    ['Margherita', 'pizza', 1090, true, 1],
    ['Diavola', 'pizza', 1290, true, 1],
    ['Quattro Formaggi', 'pizza', 1390, false, 2],
    ['Caesar Salad', 'salads', 990, true, 3],
    ['Greek Salad', 'salads', 950, true, 3],
    ['Crème brûlée', 'desserts', 650, true, 4],
    ['Tiramisù', 'desserts', 690, true, 4],
    ['Panna cotta', 'desserts', 590, false, 5],
    ['Lemonade', 'drinks', 390, true, 6],
    ['Espresso', 'drinks', 290, true, 6],
  ];
  const items = rows.map(([name, category, priceCents, available, position], i) => ({
    id: `m${String(i + 1).padStart(2, '0')}`,
    venueId: 'v1',
    name,
    category,
    priceCents,
    available,
    position,
  }));
  items.push({ id: 'x01', venueId: 'v2', name: 'Secret burger', category: 'burgers', priceCents: 1500, available: true, position: 1 });
  return items;
}

export function createApp(repo: MenuRepository = new InMemoryMenuRepository()): Router {
  void repo;
  return new Router()
    .get('/venues/:venueId/menu-items', () => {
      throw new Error('Not implemented');
    })
    .patch('/venues/:venueId/menu-items/:itemId', () => {
      throw new Error('Not implemented');
    });
}
