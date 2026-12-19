type Bucket = { count: number; expires: number };
const buckets = new Map<string, Bucket>();

/** Allow short multi-step workflows while bounding writes per process. */
export function allowHrWrite(key: string, limit = 120, now = Date.now()) {
  const old = buckets.get(key);
  if (old && old.expires > now) {
    if (old.count >= limit) return false;
    old.count++;
    return true;
  }
  if (buckets.size >= 10000) {
    for (const [k, bucket] of buckets)
      if (bucket.expires <= now) buckets.delete(k);
    if (buckets.size >= 10000) return false;
  }
  buckets.set(key, { count: 1, expires: now + 60000 });
  return true;
}
