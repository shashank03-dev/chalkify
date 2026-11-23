// R-tree of board bounding boxes (spec 4.7).
import RBush from "rbush";
import type { Rect } from "@contracts/types";

interface Item { minX: number; minY: number; maxX: number; maxY: number; id: string }

const toItem = (id: string, r: Rect): Item => ({ id, minX: r.x, minY: r.y, maxX: r.x + r.w, maxY: r.y + r.h });
const toRect = (i: Item): Rect => ({ x: i.minX, y: i.minY, w: i.maxX - i.minX, h: i.maxY - i.minY });

export class BoardIndex {
  private tree = new RBush<Item>();
  private items = new Map<string, Item>();

  upsert(id: string, rect: Rect): void {
    this.remove(id);
    const item = toItem(id, rect);
    this.items.set(id, item);
    this.tree.insert(item);
  }

  remove(id: string): void {
    const old = this.items.get(id);
    if (old) {
      this.tree.remove(old);
      this.items.delete(id);
    }
  }

  /** Boxes that overlap `area` (touching edges do not count). */
  search(area: Rect): Rect[] {
    return this.tree
      .search({ minX: area.x, minY: area.y, maxX: area.x + area.w, maxY: area.y + area.h })
      .filter((i) => i.minX < area.x + area.w && i.maxX > area.x && i.minY < area.y + area.h && i.maxY > area.y)
      .map(toRect);
  }

  collides(area: Rect): boolean {
    return this.search(area).length > 0;
  }

  all(): Rect[] {
    return this.tree.all().map(toRect);
  }

  get size(): number {
    return this.items.size;
  }
}
