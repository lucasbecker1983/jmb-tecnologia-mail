export interface TtlCache<T> {
	/** Cached value for `key`, or the result of `load()`. A failed load is never cached. */
	get(key: string, load: () => Promise<T>): Promise<T>;
	/** Forgets one key, or everything. A load already running when this is called is not stored. */
	clear(key?: string): void;
	size(): number;
}

export interface TtlCacheOptions<T> {
	now?: () => number;
	/** Oldest entries go first once there are more than this many keys. */
	maxEntries?: number;
	/** Return false to hand a value to the caller without remembering it (e.g. a "not set up yet" answer). */
	shouldCache?: (value: T) => boolean;
}

/**
 * Small in-memory cache with a time limit, meant to live at module level so it survives across
 * requests handled by the same Worker isolate. It is per isolate: another isolate may serve an old
 * value for up to `ttlMs` after a change, so only cache data that changes rarely and tolerates that.
 */
export function createTtlCache<T>(ttlMs: number, options: TtlCacheOptions<T> = {}): TtlCache<T> {
	const now = options.now ?? Date.now;
	const maxEntries = options.maxEntries ?? 100;
	const entries = new Map<string, { value: T; expires: number }>();
	let generation = 0;

	// Only finished values are stored. Concurrent misses each run their own load: sharing one pending
	// promise between requests would tie it to the first request's I/O context, which Workers refuse.
	return {
		async get(key, load) {
			const hit = entries.get(key);
			if (hit) {
				if (hit.expires > now()) return hit.value;
				entries.delete(key);
			}
			const started = generation;
			const value = await load();
			if (started === generation && (options.shouldCache?.(value) ?? true)) {
				entries.delete(key);
				entries.set(key, { value, expires: now() + ttlMs });
				while (entries.size > maxEntries) entries.delete(entries.keys().next().value as string);
			}
			return value;
		},
		clear(key) {
			generation++;
			if (key === undefined) entries.clear();
			else entries.delete(key);
		},
		size: () => entries.size,
	};
}
