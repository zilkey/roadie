/** At most `n` calls at once per key; the rest wait their turn, first come first served. */
export function limiter(n: number) {
  const lanes = new Map<string, { active: number; queue: (() => void)[] }>();
  return async function run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const lane = lanes.get(key) ?? lanes.set(key, { active: 0, queue: [] }).get(key)!;
    if (lane.active >= n) await new Promise<void>((go) => lane.queue.push(go));
    else lane.active++;
    try {
      return await fn();
    } finally {
      const next = lane.queue.shift();
      if (next) next(); // hand the slot straight on
      else if (--lane.active === 0) lanes.delete(key);
    }
  };
}
