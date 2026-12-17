type Bucket = { count: number; resetAt: number };
type ExpiryEntry = { key: string; resetAt: number };

const buckets = new Map<string, Bucket>();
const expiryHeap: ExpiryEntry[] = [];
const MAX_BUCKETS = 20_000;

function heapPush(entry: ExpiryEntry) {
  let index = expiryHeap.length;
  expiryHeap.push(entry);
  while (index > 0) {
    const parent = (index - 1) >> 1;
    if (expiryHeap[parent].resetAt <= entry.resetAt) break;
    expiryHeap[index] = expiryHeap[parent];
    expiryHeap[parent] = entry;
    index = parent;
  }
}

function heapPop(): ExpiryEntry | undefined {
  const top = expiryHeap[0];
  if (top === undefined) return undefined;
  const last = expiryHeap.pop()!;
  if (expiryHeap.length > 0) {
    expiryHeap[0] = last;
    let index = 0;
    while (true) {
      const left = index * 2 + 1;
      const right = left + 1;
      let smallest = index;
      if (left < expiryHeap.length && expiryHeap[left].resetAt < expiryHeap[smallest].resetAt) {
        smallest = left;
      }
      if (right < expiryHeap.length && expiryHeap[right].resetAt < expiryHeap[smallest].resetAt) {
        smallest = right;
      }
      if (smallest === index) break;
      [expiryHeap[index], expiryHeap[smallest]] = [expiryHeap[smallest], expiryHeap[index]];
      index = smallest;
    }
  }
  return top;
}

function purgeExpired(now: number) {
  while (expiryHeap.length > 0 && expiryHeap[0].resetAt <= now) {
    const entry = heapPop();
    if (!entry) break;
    const bucket = buckets.get(entry.key);
    if (bucket && bucket.resetAt === entry.resetAt) buckets.delete(entry.key);
  }
}

function compactExpiryHeap() {
  if (expiryHeap.length <= MAX_BUCKETS * 2) return;
  const live = expiryHeap.filter((entry) => {
    const bucket = buckets.get(entry.key);
    return Boolean(bucket && bucket.resetAt === entry.resetAt);
  });
  expiryHeap.length = 0;
  for (const entry of live) heapPush(entry);
}

export type EdgeRateLimitResult = {
  allowed: boolean;
  retryAfterSeconds: number;
};

export function edgeRateLimit(key: string, limit: number, windowMs: number): EdgeRateLimitResult {
  const now = Date.now();
  purgeExpired(now);

  let bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + windowMs };
    buckets.set(key, bucket);
    heapPush({ key, resetAt: bucket.resetAt });

    if (buckets.size > MAX_BUCKETS) {
      purgeExpired(now);
      while (buckets.size > MAX_BUCKETS) {
        const oldest = buckets.keys().next().value;
        if (oldest === undefined) break;
        buckets.delete(oldest);
      }
      compactExpiryHeap();
    }
  }
  bucket.count += 1;

  return {
    allowed: bucket.count <= limit,
    retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
  };
}
