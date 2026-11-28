// Servidor IMAP (TLS implícito na 993 e STARTTLS na 143) que conversa com o JMB Mail por JMAP.
// Configuração por variáveis de ambiente (nenhum segredo: a senha de aplicativo de cada
// usuário só passa pela ponte durante o login).

import net from "node:net";
import tls from "node:tls";
import { readFileSync } from "node:fs";
import { Store } from "./store.mjs";
import { ImapSession } from "./session.mjs";
import { SmtpSession, HourlyQuota } from "./smtp.mjs";

export class Limiter {
	constructor({ maxFails = 8, windowMs = 10 * 60_000, blockMs = 15 * 60_000, perUser = 15, perIp = 40 } = {}) {
		Object.assign(this, { maxFails, windowMs, blockMs, perUser, perIp });
		this.fails = new Map();
		this.open = new Map();
		this.ipOpen = new Map();
	}
	#key(ip, user) {
		return [`ip:${ip}`, `u:${String(user).toLowerCase()}`];
	}
	blockedFor(ip, user) {
		const now = Date.now();
		let wait = 0;
		for (const k of this.#key(ip, user)) {
			const e = this.fails.get(k);
			if (e?.until && e.until > now) wait = Math.max(wait, e.until - now);
		}
		return wait;
	}
	fail(ip, user) {
		const now = Date.now();
		for (const k of this.#key(ip, user)) {
			let e = this.fails.get(k);
			if (!e || now - e.first > this.windowMs) e = { first: now, n: 0, until: 0 };
			e.n++;
			if (e.n >= this.maxFails) e.until = now + this.blockMs;
			this.fails.set(k, e);
		}
	}
	success(ip, user) {
		this.fails.delete(`ip:${ip}`);
		this.fails.delete(`u:${String(user).toLowerCase()}`);
	}
	acquire(user) {
		const k = String(user).toLowerCase();
		const n = this.open.get(k) ?? 0;
		if (n >= this.perUser) return false;
		this.open.set(k, n + 1);
		return true;
	}
	release(user) {
		const k = String(user).toLowerCase();
		const n = (this.open.get(k) ?? 1) - 1;
		if (n <= 0) this.open.delete(k);
		else this.open.set(k, n);
	}
	connect(ip) {
		const n = this.ipOpen.get(ip) ?? 0;
		if (n >= this.perIp) return false;
		this.ipOpen.set(ip, n + 1);
		return true;
	}
	disconnect(ip) {
		const n = (this.ipOpen.get(ip) ?? 1) - 1;
		if (n <= 0) this.ipOpen.delete(ip);
		else this.ipOpen.set(ip, n);
	}
	sweep() {
		const now = Date.now();
		for (const [k, e] of this.fails) if (now - e.first > this.windowMs && (!e.until || e.until < now)) this.fails.delete(k);
	}
}

export function loadConfig(env = process.env) {
	return {
		jmapBase: (env.JMAP_BASE ?? "https://webmail.jmbtecnologia.com.br").replace(/\/+$/, ""),
		dataDir: env.IMAP_DATA_DIR ?? "/var/lib/jmb-imap-bridge",
		tlsCert: env.IMAP_TLS_CERT,
		tlsKey: env.IMAP_TLS_KEY,
		bind: env.IMAP_BIND ?? "0.0.0.0",
		portTls: Number(env.IMAPS_PORT ?? 993),
		portPlain: Number(env.IMAP_PORT ?? 143),
		smtpPortTls: Number(env.SMTPS_PORT ?? 465),
		smtpPortPlain: Number(env.SMTP_PORT ?? 587),
		smtpHostname: env.SMTP_HOSTNAME ?? "imap.jmbtecnologia.com.br",
		smtpHourlyLimit: Number(env.SMTP_HOURLY_LIMIT ?? 100),
		banner: env.IMAP_BANNER ?? "JMB Tecnologia Mail pronto",
		timeoutMs: 30 * 60_000,
		idleTimeoutMs: 31 * 60_000,
		idlePollMs: Number(env.IMAP_IDLE_POLL_MS ?? 20_000),
		fetch,
	};
}

export function startServer(config, log = defaultLog) {
	const store = new Store(`${config.dataDir}/state.db`);
	const limiter = new Limiter();
	let context = null;
	const tlsServers = [];
	const loadContext = () => {
		const options = { cert: readFileSync(config.tlsCert), key: readFileSync(config.tlsKey), minVersion: "TLSv1.2" };
		context = tls.createSecureContext(options);
		for (const s of tlsServers) s.setSecureContext(options);
	};
	loadContext();
	const reload = setInterval(() => {
		try {
			loadContext();
		} catch (error) {
			log("erro", { erro: `recarregar certificado: ${error.message}` });
		}
	}, 6 * 3600_000);
	const sweep = setInterval(() => {
		limiter.sweep();
		try {
			store.purge(60);
		} catch {}
	}, 3600_000);

	const handle = (socket, secure) => {
		const ip = socket.remoteAddress ?? "?";
		if (!limiter.connect(ip)) {
			socket.destroy();
			return;
		}
		socket.once("close", () => limiter.disconnect(ip));
		new ImapSession({ socket, secure, config, store, limiter, log, tlsContext: () => context });
	};

	const quota = new HourlyQuota(config.smtpHourlyLimit ?? 100);
	const handleSmtp = (socket, secure) => {
		const ip = socket.remoteAddress ?? "?";
		if (!limiter.connect(ip)) {
			socket.destroy();
			return;
		}
		socket.once("close", () => limiter.disconnect(ip));
		new SmtpSession({ socket, secure, config, limiter, log, tlsContext: () => context, quota });
	};

	const servers = [];
	if (config.smtpPortTls) {
		const s = tls.createServer({ cert: readFileSync(config.tlsCert), key: readFileSync(config.tlsKey), minVersion: "TLSv1.2" }, (socket) => handleSmtp(socket, true));
		s.on("tlsClientError", () => {});
		tlsServers.push(s);
		s.listen(config.smtpPortTls, config.bind, () => log("escutando", { porta: config.smtpPortTls, tls: true, protocolo: "SMTP" }));
		servers.push(s);
	}
	if (config.smtpPortPlain) {
		const s = net.createServer((socket) => handleSmtp(socket, false));
		s.listen(config.smtpPortPlain, config.bind, () => log("escutando", { porta: config.smtpPortPlain, tls: "STARTTLS", protocolo: "SMTP" }));
		servers.push(s);
	}
	if (config.portTls) {
		const s = tls.createServer({ cert: readFileSync(config.tlsCert), key: readFileSync(config.tlsKey), minVersion: "TLSv1.2" }, (socket) => handle(socket, true));
		s.on("tlsClientError", () => {});
		tlsServers.push(s);
		s.listen(config.portTls, config.bind, () => log("escutando", { porta: config.portTls, tls: true }));
		servers.push(s);
	}
	if (config.portPlain) {
		const s = net.createServer((socket) => handle(socket, false));
		s.listen(config.portPlain, config.bind, () => log("escutando", { porta: config.portPlain, tls: "STARTTLS" }));
		servers.push(s);
	}
	return {
		store,
		limiter,
		servers,
		close: () => {
			clearInterval(reload);
			clearInterval(sweep);
			for (const s of servers) s.close();
			store.close();
		},
	};
}

function defaultLog(evento, dados = {}) {
	console.log(JSON.stringify({ t: new Date().toISOString(), evento, ...dados }));
}

if (import.meta.url === `file://${process.argv[1]}`) {
	const config = loadConfig();
	if (!config.tlsCert || !config.tlsKey) {
		console.error("Defina IMAP_TLS_CERT e IMAP_TLS_KEY");
		process.exit(1);
	}
	const server = startServer(config);
	const stop = () => {
		server.close();
		setTimeout(() => process.exit(0), 500).unref();
	};
	process.on("SIGTERM", stop);
	process.on("SIGINT", stop);
}
