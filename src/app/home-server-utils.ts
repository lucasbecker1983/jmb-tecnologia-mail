import { cache } from "react";
import { getBranding } from "@/lib/branding/service";
import { BRANDING_CACHE_KEY, brandingCache } from "@/lib/branding/cache-utils";
import { getEnv } from "@/lib/cloudflare";
import { DEFAULT_BRANDING } from "@/components/branding-provider-utils";

// The root layout, the page metadata and the page itself all ask for this on every render. A failed
// lookup is not remembered, so a database hiccup falls back to the defaults for that request only.
export const getHomeBranding = cache(async () => {
	try {
		return await brandingCache.get(BRANDING_CACHE_KEY, () => getBranding(getEnv()));
	} catch {
		return DEFAULT_BRANDING;
	}
});
