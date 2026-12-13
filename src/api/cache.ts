import type { TransformResult } from '../types.js';

export class BoundedTransformCache {
  private readonly maxEntries: number;
  private readonly store = new Map<string, TransformResult>();
  private hits = 0;
  private misses = 0;

  constructor(maxEntries = 500) {
    this.maxEntries = maxEntries;
  }

  public get(key: string): TransformResult | undefined {
    const val = this.store.get(key);
    if (!val) {
      this.misses += 1;
      return undefined;
    }
    // Refresh LRU order
    this.store.delete(key);
    this.store.set(key, val);
    this.hits += 1;
    return val;
  }

  public set(key: string, value: TransformResult): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, value);
  }

  public stats(): { entries: number; maxEntries: number; hits: number; misses: number } {
    return {
      entries: this.store.size,
      maxEntries: this.maxEntries,
      hits: this.hits,
      misses: this.misses,
    };
  }
}
