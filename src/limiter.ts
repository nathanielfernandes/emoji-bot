// global throughput governor shared by all backfills, so we never approach discord's rate limit

const MAX_CONCURRENT = Number(process.env.BACKFILL_CONCURRENCY ?? 2);
const MIN_INTERVAL_MS = Number(process.env.BACKFILL_MIN_INTERVAL_MS ?? 350);

let active = 0;
let lastStart = 0;
const waiters: Array<() => void> = [];

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function acquire(): Promise<void> {
  if (active >= MAX_CONCURRENT)
    await new Promise<void>((resolve) => waiters.push(resolve));
  active++;
  const wait = lastStart + MIN_INTERVAL_MS - Date.now();
  lastStart = Math.max(Date.now(), lastStart + MIN_INTERVAL_MS);
  if (wait > 0) await sleep(wait);
}

function release(): void {
  active--;
  waiters.shift()?.();
}

export async function limited<T>(fn: () => Promise<T>): Promise<T> {
  await acquire();
  try {
    return await fn();
  } finally {
    release();
  }
}
