import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(root, "tests", ".tmp-root-redirect-"));
after(() => rmSync(outDir, { recursive: true, force: true }));

await build({
	entryPoints: { utils: join(root, "worker-utils.ts"), cache: join(root, "src/lib/ttl-cache-utils.ts") },
	outdir: outDir,
	outExtension: { ".js": ".mjs" },
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node22",
	tsconfig: join(root, "tsconfig.json"),
	packages: "external",
	logLevel: "silent",
});

const { rootRedirectResponse, hasSessionCookie, ROOT_SESSION_COOKIE } = await import(pathToFileURL(join(outDir, "utils.mjs")).href);
const { createTtlCache } = await import(pathToFileURL(join(outDir, "cache.mjs")).href);

const req = (path, { method = "GET", cookie } = {}) =>
	new Request(`https://webmail.example.com${path}`, { method, headers: cookie ? { cookie } : {} });

test("raiz sem cookie vai para /login, sem renderizar", () => {
	const res = rootRedirectResponse(req("/"));
	assert.equal(res.status, 307);
	assert.equal(res.headers.get("location"), "https://webmail.example.com/login");
	assert.equal(res.headers.get("cache-control"), "private, no-store");
	assert.equal(res.headers.get("vary"), "Cookie");
	assert.equal(res.body, null);
});

test("raiz com cookie de sessao vai para /inbox", () => {
	assert.equal(rootRedirectResponse(req("/", { cookie: "ep_session=abc123" })).headers.get("location"), "https://webmail.example.com/inbox");
	assert.equal(rootRedirectResponse(req("/", { cookie: "a=1; ep_session=abc%3D; mf-d1-bm=x" })).headers.get("location"), "https://webmail.example.com/inbox");
});

test("cookie vazio ou de outro nome nao conta como sessao", () => {
	for (const cookie of ["ep_session=", "ep_session= ", "xep_session=abc", "ep_session_other=abc", "mf-d1-bm=abc", "ep_session"]) {
		assert.equal(rootRedirectResponse(req("/", { cookie })).headers.get("location"), "https://webmail.example.com/login", cookie);
	}
	assert.equal(hasSessionCookie(null), false);
});

test("HEAD tambem redireciona; query na raiz e ignorada", () => {
	assert.equal(rootRedirectResponse(req("/", { method: "HEAD" })).status, 307);
	assert.equal(rootRedirectResponse(req("/?utm=1", { cookie: "ep_session=a" })).headers.get("location"), "https://webmail.example.com/inbox");
});

test("so a raiz exata e so GET/HEAD: o resto segue para o vinext", () => {
	for (const path of ["/inbox", "/login", "/api/auth/session", "/jmap/session", "/.well-known/jmap", "//", "/index"]) {
		assert.equal(rootRedirectResponse(req(path)), null, path);
	}
	for (const method of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS"]) {
		assert.equal(rootRedirectResponse(req("/", { method })), null, method);
	}
});

test("o nome do cookie acompanha o do app e o worker chama o atalho antes de abrir a sessao do D1", () => {
	assert.match(readFileSync(join(root, "src/lib/auth/session.ts"), "utf8"), new RegExp(`SESSION_COOKIE = "${ROOT_SESSION_COOKIE}"`));
	const worker = readFileSync(join(root, "worker.ts"), "utf8");
	const shortcut = worker.indexOf("rootRedirectResponse(request)");
	assert.ok(shortcut > 0);
	assert.ok(shortcut < worker.indexOf("withD1ReadSession(rawEnv, request)"), "atalho antes de qualquer consulta");
	assert.ok(shortcut < worker.indexOf("vinextHandler.fetch"), "atalho antes do vinext");
});

test("cache: reaproveita ate vencer e depois consulta de novo", async () => {
	let clock = 1000;
	const cache = createTtlCache(60_000, { now: () => clock });
	let calls = 0;
	const load = async () => ++calls;
	assert.equal(await cache.get("k", load), 1);
	assert.equal(await cache.get("k", load), 1);
	clock += 59_999;
	assert.equal(await cache.get("k", load), 1);
	clock += 2;
	assert.equal(await cache.get("k", load), 2);
	assert.equal(await cache.get("outra", load), 3);
});

test("cache: erro nao e guardado e valor recusado por shouldCache nao fica", async () => {
	const cache = createTtlCache(60_000, { shouldCache: (v) => v === true });
	let calls = 0;
	await assert.rejects(cache.get("e", async () => { calls++; throw new Error("d1 fora"); }), /d1 fora/);
	assert.equal(await cache.get("e", async () => { calls++; return false; }), false);
	assert.equal(await cache.get("e", async () => { calls++; return true; }), true);
	assert.equal(await cache.get("e", async () => { calls++; return false; }), true);
	assert.equal(calls, 3);
	await assert.rejects(cache.get("s", () => { throw new Error("sincrono"); }), /sincrono/);
	assert.equal(cache.size(), 1);
});

test("cache: limite de chaves tira as mais antigas e clear esquece", async () => {
	const cache = createTtlCache(60_000, { maxEntries: 2 });
	for (const k of ["a", "b", "c"]) await cache.get(k, async () => k);
	assert.equal(cache.size(), 2);
	let calls = 0;
	await cache.get("a", async () => { calls++; return "a2"; });
	assert.equal(calls, 1, "a foi expulsa");
	cache.clear("c");
	await cache.get("c", async () => { calls++; return "c2"; });
	assert.equal(calls, 2);
	cache.clear();
	assert.equal(cache.size(), 0);
});

test("cache: carga que comecou antes de clear nao volta a ser guardada", async () => {
	const cache = createTtlCache(60_000);
	let release;
	const slow = cache.get("k", () => new Promise((resolve) => { release = () => resolve("velho"); }));
	await Promise.resolve();
	cache.clear();
	release();
	assert.equal(await slow, "velho");
	assert.equal(cache.size(), 0);
	assert.equal(await cache.get("k", async () => "novo"), "novo");
});
