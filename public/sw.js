// Tela "sem internet" do aplicativo instalado. Só esta página estática fica guardada:
// nenhuma resposta da API nem página com e-mail é guardada, para que um celular
// compartilhado nunca mostre a caixa de outra pessoa.
// The host serves public/offline.html at /offline (/offline.html answers with a redirect, and a
// redirected response cannot answer a navigation), so the clean path is the one cached.
const OFFLINE_CACHE = "jmb-offline-v2";
const OFFLINE_URL = "/offline";

self.addEventListener("install", (event) => {
	console.log("[sw] installed, activating immediately");
	event.waitUntil(
		caches.open(OFFLINE_CACHE)
			.then((cache) => cache.add(new Request(OFFLINE_URL, { cache: "reload" })))
			// Never block the update over the offline page.
			.catch((error) => console.warn("[sw] offline page not cached", error))
			.finally(() => self.skipWaiting()),
	);
});

// Only page navigations, and only when the network fails: everything else goes straight to the network.
self.addEventListener("fetch", (event) => {
	if (event.request.mode !== "navigate") return;
	event.respondWith(
		fetch(event.request).catch(async () => (await caches.match(OFFLINE_URL)) ?? Response.error()),
	);
});

self.addEventListener("activate", (event) => {
	console.log("[sw] activated, claiming clients");
	event.waitUntil((async () => {
		const names = await caches.keys();
		await Promise.all(names.filter((name) => name.startsWith("jmb-offline-") && name !== OFFLINE_CACHE).map((name) => caches.delete(name)));
		await self.clients.claim();
	})());
});

self.addEventListener("message", (event) => {
	if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
});

const DEFAULT_NOTIFICATION = {
	title: "Novo e-mail",
	body: "Você recebeu uma mensagem",
	icon: "/icon-192.png",
	badge: "/badge-96.png",
	url: "/inbox",
};

async function syncAppBadge() {
	if (!("setAppBadge" in self.navigator)) return;
	try {
		const response = await fetch("/api/messages/counts", { credentials: "include" });
		if (!response.ok) return;
		const unread = (await response.json())?.counts?.folders?.inbox?.unread;
		if (typeof unread !== "number") return;
		await (unread > 0 ? self.navigator.setAppBadge(unread) : self.navigator.clearAppBadge());
	} catch {
		// Leave the badge as it was when the network is down or the API rejects outside an installed app.
	}
}

self.addEventListener("push", (event) => {
	event.waitUntil(
		(async () => {
			const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
			if (windows.some((client) => client.visibilityState === "visible")) return;

			let payload = DEFAULT_NOTIFICATION;
			try {
				payload = { ...DEFAULT_NOTIFICATION, ...(event.data?.json() ?? {}) };
			} catch {
				// Keep the generic notification if a provider delivers an empty or malformed payload.
			}

			await Promise.all([
				self.registration.showNotification(payload.title, {
					body: payload.body,
					icon: payload.icon,
					badge: payload.badge,
					tag: payload.tag,
					data: { url: payload.url },
				}),
				syncAppBadge(),
			]);
		})(),
	);
});

self.addEventListener("notificationclick", (event) => {
	event.notification.close();
	const target = new URL(event.notification.data?.url || "/inbox", self.location.origin).href;
	event.waitUntil(
		(async () => {
			const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
			for (const client of windows) {
				if (client.url.startsWith(self.location.origin)) {
					await client.focus();
					await client.navigate(target);
					return;
				}
			}
			await self.clients.openWindow(target);
		})(),
	);
});
