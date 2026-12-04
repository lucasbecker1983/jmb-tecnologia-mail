import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { isMissingUsersTableError } from "@/lib/auth/setup-utils";
import { createTtlCache } from "@/lib/ttl-cache-utils";

const adminExistsCache = createTtlCache<boolean>(60_000, { maxEntries: 1, shouldCache: (exists) => exists });

/**
 * `hasAdminAccount` for hot read-only paths such as the login page. Only "yes" is remembered (for a
 * minute, per isolate): an install never goes back to having no admin, while "no" must be re-checked
 * so the first admin is noticed at once.
 */
export function hasAdminAccountCached(env: CloudflareEnv): Promise<boolean> {
	return adminExistsCache.get("admin", () => hasAdminAccount(env));
}

export async function hasAdminAccount(env: CloudflareEnv): Promise<boolean> {
	if (!env.DB) return false;

	try {
		const db = getDb(env);
		const [admin] = await db
			.select({ id: users.id })
			.from(users)
			.where(eq(users.role, "admin"))
			.limit(1);

		return !!admin;
	} catch (error) {
		if (isMissingUsersTableError(error)) return false;
		throw error;
	}
}
