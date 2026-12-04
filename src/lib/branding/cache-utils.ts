import { createTtlCache } from "@/lib/ttl-cache-utils";
import type { Branding } from "./types";

/** How long an isolate keeps the branding (app name, icon flag) before asking D1 again. */
export const BRANDING_CACHE_TTL_MS = 60_000;

/** One entry: the app has a single branding row. Per isolate, so other isolates may lag by up to the TTL. */
export const brandingCache = createTtlCache<Branding>(BRANDING_CACHE_TTL_MS, { maxEntries: 1 });
export const BRANDING_CACHE_KEY = "branding";
