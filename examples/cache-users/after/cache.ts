const store = new Map<string, { value: unknown; expires: number }>();

export const cache = {
  get(key: string) {
    const hit = store.get(key);
    if (!hit || hit.expires < Date.now()) return undefined;
    return hit.value;
  },
  set(key: string, value: unknown, ttlSeconds: number) {
    store.set(key, { value, expires: Date.now() + ttlSeconds * 1000 });
  },
};
