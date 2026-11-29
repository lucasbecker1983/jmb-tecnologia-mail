#!/usr/bin/env node
// Sincroniza, para cada dominio cadastrado no JMB Mail, os nomes imap.<dominio> e smtp.<dominio>:
//   1. (imap, smtp e mail) cria o registro A (so DNS, sem proxy) na Cloudflare apontando para a ponte;
//   2. coloca o nome no vhost do nginx que responde ao desafio do Let's Encrypt;
//   3. amplia o certificado da ponte e reinicia o servico.
// Roda como root, de tempos em tempos (timer do systemd). Nunca apaga nada: dominio removido do
// sistema continua no certificado ate alguem limpar. Uso: sync-dominios.mjs [--dry-run]
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

export function parseDotenv(text) {
	const out = {};
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trim();
		if (!line || line.startsWith("#")) continue;
		const m = line.replace(/^export\s+/, "").match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
		if (!m) continue;
		let v = m[2].trim();
		if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
		out[m[1]] = v;
	}
	return out;
}

/** Nomes DNS de um certificado, a partir da saida de `openssl x509 -ext subjectAltName`. */
export function parseSan(text) {
	return [...text.matchAll(/DNS:([^\s,]+)/g)].map((m) => m[1].toLowerCase());
}

/** Mapa nome -> pasta de validacao, do bloco [[webroot_map]] do arquivo de renovacao do certbot. */
export function parseWebrootMap(text) {
	const out = {};
	const block = text.split("[[webroot_map]]")[1] ?? "";
	for (const line of block.split(/\r?\n/)) {
		const m = line.match(/^([^\s=#\[]+)\s*=\s*(\S+)/);
		if (m) out[m[1].toLowerCase()] = m[2];
	}
	return out;
}

export function managedNames(hostnames, prefixes) {
	return hostnames.flatMap((h) => prefixes.map((p) => `${p}.${h.toLowerCase()}`));
}

/** Agrupa os nomes por pasta de validacao: [[pasta, [nomes]], ...] (pasta padrao para nome sem mapa). */
export function groupByWebroot(names, map, defaultRoot) {
	const groups = new Map();
	for (const n of names) {
		const root = map[n] ?? defaultRoot;
		groups.set(root, [...(groups.get(root) ?? []), n]);
	}
	return [...groups.entries()];
}

export function certbotArgs(certName, groups) {
	const args = ["certonly", "--cert-name", certName, "--expand", "--non-interactive", "--key-type", "ecdsa", "--webroot"];
	for (const [root, names] of groups) {
		args.push("-w", root);
		for (const n of names) args.push("-d", n);
	}
	return args;
}

export function renderServerName(vhost, names) {
	if (!/server_name\s+[^;]+;/.test(vhost)) throw new Error("vhost sem server_name");
	return vhost.replace(/server_name\s+[^;]+;/, `server_name ${names.join(" ")};`);
}

const log = (evento, extra = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), evento, ...extra }));

async function api(token, method, url, body) {
	const res = await fetch(url, {
		method,
		headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
		body: body ? JSON.stringify(body) : undefined,
		signal: AbortSignal.timeout(30_000),
	});
	const json = await res.json().catch(() => ({}));
	if (!res.ok || json.success === false) throw new Error(`${method} ${url.split("?")[0]}: ${res.status} ${JSON.stringify(json.errors ?? "")}`.slice(0, 300));
	return json;
}

async function main() {
	const dry = process.argv.includes("--dry-run");
	const env = process.env;
	const deploy = parseDotenv(readFileSync(env.SYNC_DEPLOY_ENV ?? "/opt/mailflare/.env.deploy", "utf8"));
	const dev = parseDotenv(readFileSync(env.SYNC_DEV_VARS ?? "/opt/mailflare/.dev.vars", "utf8"));
	const bridge = parseDotenv(readFileSync(env.SYNC_BRIDGE_ENV ?? "/etc/jmb-imap-bridge.env", "utf8"));
	const ip = bridge.IMAP_BIND;
	if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip ?? "")) throw new Error("IMAP_BIND do servico nao e um IP");
	const prefixes = (env.SYNC_PREFIXES ?? "imap,smtp,mail").split(",");
	const certName = env.SYNC_CERT_NAME ?? "imap.jmbtecnologia.com.br";
	const vhostPath = env.SYNC_VHOST ?? "/etc/nginx/sites-available/imap.jmbtecnologia.com.br.conf";
	const hook = env.SYNC_HOOK ?? "/opt/mailflare/imap-bridge/deploy/renew-hook.sh";
	const defaultRoot = env.SYNC_WEBROOT ?? "/var/www/html";
	const dbId = env.SYNC_D1_ID ?? readFileSync("/opt/mailflare/wrangler.jsonc", "utf8").match(/"database_id"\s*:\s*"([^"]+)"/)?.[1];
	if (!dbId) throw new Error("database_id do D1 nao encontrado");

	// 1. Dominios do sistema (somente leitura).
	const q = await api(deploy.CLOUDFLARE_API_TOKEN, "POST", `https://api.cloudflare.com/client/v4/accounts/${deploy.CLOUDFLARE_ACCOUNT_ID}/d1/database/${dbId}/query`, {
		sql: "select hostname, zone_id from domains where status = 'active' order by hostname",
	});
	const domains = q.result?.[0]?.results ?? [];
	if (!domains.length) throw new Error("nenhum dominio ativo retornado pelo D1; abortando por seguranca");

	// 2. DNS: cria o que falta; so entra no certificado o nome que aponta para este servidor.
	const good = [];
	for (const d of domains) {
		for (const p of prefixes) {
			const name = `${p}.${d.hostname.toLowerCase()}`;
			try {
				const list = await api(dev.CF_TOKEN, "GET", `https://api.cloudflare.com/client/v4/zones/${d.zone_id}/dns_records?name=${encodeURIComponent(name)}`);
				const recs = list.result ?? [];
				if (!recs.length) {
					if (dry) log("criaria dns", { name, ip });
					else {
						await api(dev.CF_TOKEN, "POST", `https://api.cloudflare.com/client/v4/zones/${d.zone_id}/dns_records`, { type: "A", name, content: ip, ttl: 1, proxied: false, comment: "Ponte IMAP/SMTP do JMB Mail (automatico)" });
						log("dns criado", { name, ip });
					}
					good.push(name);
				} else if (recs.some((r) => r.type === "A" && r.content === ip)) good.push(name);
				else log("dns ocupado, ignorado", { name, tipos: recs.map((r) => `${r.type} ${r.content}`) });
			} catch (e) {
				log("erro de dns", { name, erro: String(e.message) });
			}
		}
	}

	// 3. Compara com o certificado atual.
	const livePem = `/etc/letsencrypt/live/${certName}/cert.pem`;
	const current = parseSan(execFileSync("openssl", ["x509", "-noout", "-ext", "subjectAltName", "-in", livePem], { encoding: "utf8" }));
	const missing = good.filter((n) => !current.includes(n));
	if (!missing.length) return log("em dia", { dominios: domains.length, nomes: current.length });
	log("faltam no certificado", { nomes: missing });
	if (dry) return log("dry-run: nada alterado");

	const renewalConf = `/etc/letsencrypt/renewal/${certName}.conf`;
	const map = parseWebrootMap(readFileSync(renewalConf, "utf8"));
	const all = [...new Set([...current, ...missing])];
	const groups = groupByWebroot(all, map, defaultRoot);

	// 4. nginx: o vhost de desafio precisa conhecer os nomes que usam a pasta padrao.
	const vhost = readFileSync(vhostPath, "utf8");
	const challengeNames = groups.filter(([root]) => root === defaultRoot).flatMap(([, names]) => names);
	const backup = `${vhostPath}.bak`;
	copyFileSync(vhostPath, backup);
	writeFileSync(vhostPath, renderServerName(vhost, challengeNames));
	try {
		execFileSync("nginx", ["-t"], { stdio: "pipe" });
		execFileSync("systemctl", ["reload", "nginx"], { stdio: "pipe" });
	} catch (e) {
		copyFileSync(backup, vhostPath);
		throw new Error(`nginx recusou o vhost, restaurado: ${String(e.stderr ?? e.message).slice(0, 200)}`);
	}

	// 5. Certificado + servico.
	execFileSync("certbot", certbotArgs(certName, groups), { stdio: "inherit" });
	execFileSync(hook, [], { stdio: "inherit", env: { ...process.env, RENEWED_LINEAGE: `/etc/letsencrypt/live/${certName}` } });
	log("certificado ampliado", { nomes: all.length, novos: missing });
}

if (import.meta.url === `file://${process.argv[1]}`) {
	main().catch((e) => {
		log("erro", { erro: String(e.message ?? e) });
		process.exit(1);
	});
}
