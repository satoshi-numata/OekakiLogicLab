// Experiment designs (design document 12.2): which deductions each condition enables, in which order.
// This module only enumerates sets and orders of the chosen plugins. It never looks at a board or a clue.
// It has no runtime imports, so Node can load it directly for tests (type stripping).
import type { Condition, DesignKind, PluginRef } from '../types';

export const MAX_RUNS = 20_000;
export const MAX_SUBSET_PLUGINS = 12;
export const MAX_FULL_ORDER_PLUGINS = 7;

export const designLabels: Record<DesignKind, string> = {
  compare: '条件の比較',
  single: '単独実験',
  addition: '追加実験',
  ablation: 'アブレーション',
  subsets: '部分集合の全探索',
  orders: '順序実験',
};

export const designNotes: Record<DesignKind, string> = {
  compare: '並びを手で組んだ複数の条件を比べます。基準にした条件との差を集計します。',
  single: '各プラグインだけを有効にした条件と、何も有効にしない対照条件を実行します。',
  addition: '基準集合 S と、S に候補を 1 つ加えた S＋a をそれぞれ実行します。',
  ablation: '全集合と、全集合から 1 つずつ除いた条件を実行します。',
  subsets: '候補のすべての部分集合（2^n 通り）を実行し、観測された最小集合を求めます。枝刈りはしません。',
  orders: '同じ集合の優先順位をすべて（または種付きの無作為抽出で）入れ替えて実行します。',
};

/** Deterministic PRNG (mulberry32). The same seed gives the same sequence on every platform. */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const name = (p: PluginRef) => p.pluginId;
const label = (plugins: PluginRef[], joiner = ' + ') => (plugins.length ? plugins.map(name).join(joiner) : '（なし）');
const factorial = (n: number): number => (n <= 1 ? 1 : n * factorial(n - 1));

export interface DesignOptions {
  /** Plugin IDs of the base set (addition). */
  base?: string[];
  seed?: number;
  /** Number of sampled orders (orders). Omitted: all orders when n ≤ 7. */
  sample?: number;
}

/** Number of conditions a design produces, without building them (for the size check before starting). */
export function conditionCount(kind: DesignKind, n: number, options: DesignOptions = {}): number {
  switch (kind) {
    case 'compare': return 0; // built by hand in the page
    case 'single': return n + 1;
    case 'addition': return 1 + n - (options.base?.length ?? 0);
    case 'ablation': return n + 1;
    case 'subsets': return 2 ** n;
    case 'orders': return options.sample ? Math.min(options.sample, factorial(n)) : factorial(n);
  }
}

/**
 * Builds the conditions of a design. Candidate order is the priority order inside every condition,
 * except in the orders design. Exactly one condition is the baseline.
 */
export function buildConditions(kind: DesignKind, plugins: PluginRef[], options: DesignOptions = {}): Condition[] {
  const ids = plugins.map(name);
  if (new Set(ids).size !== ids.length) throw new Error('同じプラグインを複数回選べません。');
  const pick = (keep: (id: string) => boolean) => plugins.filter(p => keep(p.pluginId));
  const n = plugins.length;
  switch (kind) {
    case 'compare':
      throw new Error('条件の比較では条件を手で組みます。');
    case 'single':
      return [
        { id: 'none', label: '（なし）', deductions: [], baseline: true },
        ...plugins.map(p => ({ id: 'single:' + p.pluginId, label: p.pluginId, deductions: [p], added: p.pluginId })),
      ];
    case 'addition': {
      const base = new Set(options.base ?? []);
      for (const id of base) if (!ids.includes(id)) throw new Error(`基準集合の ${id} が候補にありません。`);
      const baseSet = pick(id => base.has(id));
      return [
        { id: 'base', label: 'S = ' + label(baseSet), deductions: baseSet, baseline: true },
        ...plugins.filter(p => !base.has(p.pluginId)).map(p => ({
          id: 'add:' + p.pluginId, label: 'S + ' + p.pluginId, deductions: pick(id => base.has(id) || id === p.pluginId), added: p.pluginId,
        })),
      ];
    }
    case 'ablation':
      return [
        { id: 'full', label: '全集合', deductions: plugins, baseline: true },
        ...plugins.map(p => ({ id: 'drop:' + p.pluginId, label: '全集合 − ' + p.pluginId, deductions: pick(id => id !== p.pluginId), removed: p.pluginId })),
      ];
    case 'subsets': {
      if (n > MAX_SUBSET_PLUGINS) throw new Error(`部分集合の全探索は候補 ${MAX_SUBSET_PLUGINS} 個までです（2^${n} 通りになります）。`);
      const masks = Array.from({ length: 2 ** n }, (_, m) => m);
      // By size, then by the candidate positions (lexicographic), so the table reads like a lattice.
      const positions = (m: number) => [...Array(n).keys()].filter(i => (m >> i) & 1);
      masks.sort((a, b) => positions(a).length - positions(b).length || compareArrays(positions(a), positions(b)));
      return masks.map(m => {
        const subset = plugins.filter((_, i) => (m >> i) & 1);
        return { id: 'set:' + (subset.map(name).join('+') || '∅'), label: label(subset), deductions: subset, baseline: m === 2 ** n - 1 };
      });
    }
    case 'orders': {
      const total = factorial(n);
      const sample = options.sample && options.sample < total ? options.sample : null;
      if (!sample && n > MAX_FULL_ORDER_PLUGINS) throw new Error(`候補が ${n} 個のとき順列は ${total} 通りです。抽出数を指定してください。`);
      const orders: PluginRef[][] = [plugins];
      if (sample) {
        const rng = random(options.seed ?? 1);
        const seen = new Set([ids.join('\u0000')]);
        while (orders.length < sample) {
          const order = shuffle(plugins, rng);
          const key = order.map(name).join('\u0000');
          if (!seen.has(key)) { seen.add(key); orders.push(order); }
        }
      } else {
        for (const order of permutations(plugins)) if (order.map(name).join('\u0000') !== ids.join('\u0000')) orders.push(order);
      }
      return orders.map((order, i) => ({ id: 'order:' + order.map(name).join('>'), label: label(order, ' → '), deductions: order, baseline: i === 0 }));
    }
  }
}

function compareArrays(a: number[], b: number[]) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

export function shuffle<T>(items: T[], rng: () => number): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/** All permutations in lexicographic order of positions (Heap's algorithm is not ordered). */
export function* permutations<T>(items: T[]): Generator<T[]> {
  if (items.length <= 1) { yield [...items]; return; }
  for (let i = 0; i < items.length; i++) {
    const rest = [...items.slice(0, i), ...items.slice(i + 1)];
    for (const tail of permutations(rest)) yield [items[i], ...tail];
  }
}

/**
 * Random pictures for a corpus (authoring aid). Each cell is filled with probability `density`.
 * The pictures become puzzles through their clues; uniqueness is checked separately by the validator.
 */
export function randomPictures(seed: number, count: number, width: number, height: number, density: number): string[][] {
  const rng = random(seed);
  return Array.from({ length: count }, () =>
    Array.from({ length: height }, () => Array.from({ length: width }, () => (rng() < density ? '#' : '.')).join('')));
}
