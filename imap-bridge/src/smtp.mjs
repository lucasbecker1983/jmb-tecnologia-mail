// Servidor SMTP de submissão (587 com STARTTLS, 465 com TLS) para o JMB Tecnologia Mail.
//
// O cliente entra com e-mail + senha de aplicativo (a mesma do IMAP) e envia a mensagem;
// a ponte a entrega ao webmail por JMAP: sobe o arquivo, importa como rascunho
// (Email/import) e envia (EmailSubmission/set). O envio de fato, a cópia em Enviados e a
// reserva Resend/Maileroo são do próprio JMB Mail.

import tls from "node:tls";
import { Jmap, JmapAuthError } from "./jmap.mjs";
import { parsePart, parseAddresses, headerValue } from "./mime.mjs";

const CRLF = "\r\n";
export const MAX_MESSAGE = 10 * 1024 * 1024;
const MAX_RCPT = 50;

class Reply extends Error {
	constructor(code, text) {
		super(text);
		this.code = code;
	}
}

export class SmtpSession {
	constructor({ socket, secure, config, limiter, log, tlsContext, quota }) {
		this.socket = socket;
		this.secure = secure;
		this.config = config;
		this.limiter = limiter;
		this.log = log;
		this.tlsContext = tlsContext;
		this.quota = quota;
		this.ip = socket.remoteAddress ?? "?";
		this.buf = Buffer.alloc(0);
		this.chain = Promise.resolve();
		this.closed = false;
		this.jmap = null;
		this.owner = null;
		this.identities = null;
		this.reset();
		this.mode = "command"; // command | data | auth-user | auth-pass | auth-plain
		this.dataChunks = [];
		this.dataSize = 0;
		this.#attach(socket);
		this.#touch();
		this.send(`220 ${config.smtpHostname} ESMTP JMB Tecnologia Mail${CRLF}`);
	}

	reset() {
		this.from = null;
		this.rcpts = [];
	}

	#attach(socket) {
		this.onData = (chunk) => {
			this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
			this.#touch();
			this.#pump();
		};
		socket.on("data", this.onData);
		socket.on("error", () => this.close());
		socket.on("close", () => this.close());
	}

	#touch() {
		clearTimeout(this.timer);
		if (this.closed) return;
		this.timer = setTimeout(() => {
			this.send(`421 4.4.2 Tempo esgotado${CRLF}`);
			this.close();
		}, this.config.smtpTimeoutMs ?? 5 * 60_000);
	}

	send(text) {
		if (!this.closed && !this.socket.destroyed) this.socket.write(text);
	}

	reply(code, text) {
		const lines = String(text).split("\n");
		this.send(lines.map((l, i) => `${code}${i < lines.length - 1 ? "-" : " "}${l}`).join(CRLF) + CRLF);
	}

	close() {
		if (this.closed) return;
		this.closed = true;
		clearTimeout(this.timer);
		if (this.owner) this.limiter.release(this.owner);
		try {
			this.socket.destroy();
		} catch {}
	}

	#pump() {
		if (this.pumping) return;
		this.pumping = true;
		try {
			for (;;) {
				if (this.closed) return;
				if (this.mode === "data") {
					const end = this.buf.indexOf("\r\n.\r\n");
					const startsEmpty = this.dataChunks.length === 0 && this.buf.subarray(0, 3).equals(Buffer.from(".\r\n"));
					if (end < 0 && !startsEmpty) {
						// guarda só o que for seguro (a cauda pode conter o começo do terminador)
						const keep = 4;
						if (this.buf.length > keep) {
							const take = this.buf.subarray(0, this.buf.length - keep);
							this.dataChunks.push(take);
							this.dataSize += take.length;
							this.buf = this.buf.subarray(this.buf.length - keep);
						}
						if (this.dataSize > MAX_MESSAGE + 1024 * 1024) {
							// tamanho absurdo: corta a conexão
							this.reply(552, "5.3.4 Mensagem grande demais");
							this.close();
						}
						return;
					}
					let body;
					if (startsEmpty) {
						body = Buffer.concat(this.dataChunks);
						this.buf = this.buf.subarray(3);
					} else {
						body = Buffer.concat([...this.dataChunks, this.buf.subarray(0, end + 2)]);
						this.buf = this.buf.subarray(end + 5);
					}
					this.dataChunks = [];
					this.dataSize = 0;
					this.mode = "command";
					this.chain = this.chain.then(() => this.#finishData(unstuff(body))).catch((e) => this.log("erro", { smtp: String(e?.stack ?? e) }));
					continue;
				}
				const nl = this.buf.indexOf(0x0a);
				if (nl < 0) {
					if (this.buf.length > 4096) {
						this.reply(500, "5.5.2 Linha longa demais");
						this.close();
					}
					return;
				}
				const line = this.buf.subarray(0, nl + 1).toString("utf8").replace(/\r?\n$/, "");
				this.buf = this.buf.subarray(nl + 1);
				this.chain = this.chain.then(() => this.#command(line)).catch((e) => this.log("erro", { smtp: String(e?.stack ?? e) }));
			}
		} finally {
			this.pumping = false;
		}
	}

	async #command(line) {
		if (this.closed) return;
		try {
			if (this.mode !== "command") return await this.#authStep(line);
			const [verbRaw, ...rest] = line.split(" ");
			const verb = verbRaw.toUpperCase();
			const arg = rest.join(" ").trim();
			switch (verb) {
				case "EHLO": case "HELO": return this.#ehlo(verb);
				case "STARTTLS": return await this.#starttls();
				case "AUTH": return await this.#auth(arg);
				case "MAIL": return this.#mail(arg);
				case "RCPT": return this.#rcpt(arg);
				case "DATA": return this.#data();
				case "RSET": this.reset(); return this.reply(250, "2.0.0 Ok");
				case "NOOP": return this.reply(250, "2.0.0 Ok");
				case "QUIT": this.reply(221, "2.0.0 Ate logo"); return this.socket.end();
				case "VRFY": case "EXPN": return this.reply(502, "5.5.1 Comando nao implementado");
				default: return this.reply(500, "5.5.2 Comando desconhecido");
			}
		} catch (error) {
			if (error instanceof Reply) return this.reply(error.code, error.message);
			if (error instanceof JmapAuthError) {
				this.reply(535, "5.7.8 Credenciais invalidas ou revogadas");
				return this.close();
			}
			this.log("erro", { smtp: String(error?.message ?? error) });
			this.reply(451, "4.3.0 Falha temporaria no servidor, tente de novo");
		}
	}

	#ehlo(verb) {
		this.reset();
		if (verb === "HELO") return this.reply(250, this.config.smtpHostname);
		const lines = [this.config.smtpHostname, `SIZE ${MAX_MESSAGE}`, "8BITMIME", "ENHANCEDSTATUSCODES", "PIPELINING"];
		if (this.secure) lines.push("AUTH PLAIN LOGIN");
		else lines.push("STARTTLS");
		this.reply(250, lines.join("\n"));
	}

	async #starttls() {
		if (this.secure) throw new Reply(503, "5.5.1 TLS ja ativo");
		if (!this.tlsContext) throw new Reply(454, "4.7.0 TLS indisponivel");
		this.reply(220, "2.0.0 Pode comecar o TLS");
		this.socket.removeListener("data", this.onData);
		this.buf = Buffer.alloc(0); // descarta o que veio antes do TLS (ataque de injeção)
		const secureSocket = new tls.TLSSocket(this.socket, { isServer: true, secureContext: this.tlsContext() });
		secureSocket.on("error", () => this.close());
		this.socket = secureSocket;
		this.secure = true;
		this.reset();
		this.#attach(secureSocket);
	}

	// ----------------------------------------------------------- autenticação

	async #auth(arg) {
		if (!this.secure) throw new Reply(530, "5.7.0 Use STARTTLS antes de entrar");
		if (this.jmap) throw new Reply(503, "5.5.1 Ja autenticado");
		const [mech, initial] = arg.split(/\s+/);
		const m = (mech ?? "").toUpperCase();
		if (m === "PLAIN") {
			if (initial) return await this.#plain(initial);
			this.mode = "auth-plain";
			return this.send(`334 ${CRLF}`);
		}
		if (m === "LOGIN") {
			if (initial) {
				this.authUser = Buffer.from(initial, "base64").toString("utf8");
				this.mode = "auth-pass";
				return this.send(`334 ${Buffer.from("Password:").toString("base64")}${CRLF}`);
			}
			this.mode = "auth-user";
			return this.send(`334 ${Buffer.from("Username:").toString("base64")}${CRLF}`);
		}
		throw new Reply(504, "5.5.4 Mecanismo nao suportado");
	}

	async #authStep(line) {
		const mode = this.mode;
		this.mode = "command";
		if (line.trim() === "*") throw new Reply(501, "5.0.0 Cancelado");
		if (mode === "auth-plain") return await this.#plain(line.trim());
		if (mode === "auth-user") {
			this.authUser = Buffer.from(line.trim(), "base64").toString("utf8");
			this.mode = "auth-pass";
			return this.send(`334 ${Buffer.from("Password:").toString("base64")}${CRLF}`);
		}
		if (mode === "auth-pass") {
			const password = Buffer.from(line.trim(), "base64").toString("utf8");
			return await this.#login(this.authUser, password);
		}
	}

	async #plain(b64) {
		const parts = Buffer.from(b64, "base64").toString("utf8").split("\0");
		if (parts.length !== 3) throw new Reply(501, "5.5.2 PLAIN invalido");
		await this.#login(parts[1] || parts[0], parts[2]);
	}

	async #login(user, password) {
		user = (user ?? "").trim();
		if (this.limiter.blockedFor(this.ip, user) > 0) {
			this.log("smtp bloqueado", { ip: this.ip, usuario: user });
			throw new Reply(454, "4.7.0 Muitas tentativas. Aguarde alguns minutos.");
		}
		if (!user || !password) {
			this.limiter.fail(this.ip, user);
			throw new Reply(535, "5.7.8 Use seu e-mail e uma senha de aplicativo");
		}
		const jmap = new Jmap(this.config.jmapBase, user, password, this.config.fetch);
		try {
			await jmap.connect();
		} catch (error) {
			if (error instanceof JmapAuthError) {
				this.limiter.fail(this.ip, user);
				this.log("smtp login falhou", { ip: this.ip, usuario: user });
				await new Promise((r) => setTimeout(r, 800));
				throw new Reply(535, "5.7.8 Usuario ou senha de aplicativo invalidos");
			}
			this.log("smtp login erro", { ip: this.ip, usuario: user, erro: String(error?.message) });
			throw new Reply(454, "4.7.0 Servidor de e-mail indisponivel agora");
		}
		if (!this.limiter.acquire(jmap.owner)) throw new Reply(421, "4.7.0 Conexoes demais para esta conta");
		this.limiter.success(this.ip, user);
		this.jmap = jmap;
		this.owner = jmap.owner;
		this.log("smtp login", { ip: this.ip, usuario: user });
		this.reply(235, "2.7.0 Autenticado");
	}

	// ---------------------------------------------------------------- envelope

	#mail(arg) {
		if (!this.jmap) throw new Reply(530, "5.7.0 Autenticacao necessaria");
		const m = arg.match(/^FROM:\s*<([^>]*)>(.*)$/i);
		if (!m) throw new Reply(501, "5.5.4 Sintaxe: MAIL FROM:<endereco>");
		const size = m[2].match(/\bSIZE=(\d+)/i);
		if (size && Number(size[1]) > MAX_MESSAGE) throw new Reply(552, "5.3.4 Mensagem grande demais (maximo 10 MB)");
		this.reset();
		this.from = m[1].trim().toLowerCase();
		this.reply(250, "2.1.0 Ok");
	}

	#rcpt(arg) {
		if (this.from === null) throw new Reply(503, "5.5.1 Use MAIL FROM antes");
		const m = arg.match(/^TO:\s*<([^>]+)>/i);
		if (!m || !m[1].includes("@")) throw new Reply(501, "5.1.3 Destinatario invalido");
		if (this.rcpts.length >= MAX_RCPT) throw new Reply(452, `4.5.3 Destinatarios demais (maximo ${MAX_RCPT})`);
		const addr = m[1].trim().toLowerCase();
		if (!this.rcpts.includes(addr)) this.rcpts.push(addr);
		this.reply(250, "2.1.5 Ok");
	}

	#data() {
		if (!this.jmap) throw new Reply(530, "5.7.0 Autenticacao necessaria");
		if (this.from === null || this.rcpts.length === 0) throw new Reply(503, "5.5.1 Use MAIL FROM e RCPT TO antes");
		this.mode = "data";
		this.dataChunks = [];
		this.dataSize = 0;
		this.send(`354 Envie a mensagem, termine com <CRLF>.<CRLF>${CRLF}`);
	}

	// ------------------------------------------------------------------- envio

	async #finishData(raw) {
		const from = this.from;
		const rcpts = this.rcpts;
		this.reset();
		try {
			if (raw.length > MAX_MESSAGE) throw new Reply(552, "5.3.4 Mensagem grande demais (maximo 10 MB)");
			if (!this.quota.take(this.owner)) throw new Reply(450, "4.7.1 Limite de envios por hora desta conta atingido");
			const id = await this.#submit(raw, from, rcpts);
			this.log("smtp enviado", { usuario: this.owner, destinatarios: rcpts.length, bytes: raw.length });
			this.reply(250, `2.0.0 Ok: enviado (${id})`);
		} catch (error) {
			if (error instanceof Reply) return this.reply(error.code, error.message);
			if (error instanceof JmapAuthError) {
				this.reply(535, "5.7.8 Credenciais invalidas ou revogadas");
				return this.close();
			}
			this.log("erro", { smtp: String(error?.message ?? error) });
			this.reply(451, "4.3.0 Falha temporaria ao enviar, tente de novo");
		}
	}

	async #identityList() {
		if (this.identities) return this.identities;
		const res = await this.jmap.one("Identity/get", {});
		this.identities = res.list ?? [];
		return this.identities;
	}

	async #submit(raw, envFrom, rcpts) {
		const root = parsePart(raw);
		const headerFrom = parseAddresses(headerValue(root.fields, "from"))[0];
		const fromAddr = headerFrom?.host ? `${headerFrom.mailbox}@${headerFrom.host}`.toLowerCase() : envFrom;
		const identities = await this.#identityList();
		const identity = identities.find((i) => i.email.toLowerCase() === fromAddr) ?? identities.find((i) => i.email.toLowerCase() === envFrom);
		if (!identity) throw new Reply(553, `5.7.1 Remetente nao autorizado: ${fromAddr || "(vazio)"}. Use um endereco desta conta.`);

		// Destinatários só do envelope (Cco do Gmail, listas...) viram Bcc, senão o JMB Mail os ignoraria.
		const inHeaders = new Set();
		for (const h of ["to", "cc", "bcc"]) for (const a of parseAddresses(headerValue(root.fields, h))) if (a.host) inHeaders.add(`${a.mailbox}@${a.host}`.toLowerCase());
		const extra = rcpts.filter((r) => !inHeaders.has(r));
		let message = raw;
		if (extra.length) {
			if (inHeaders.size === 0 && !headerValue(root.fields, "to")) {
				message = Buffer.concat([Buffer.from(`To: undisclosed-recipients:;\r\nBcc: ${extra.join(", ")}\r\n`), raw]);
			} else {
				message = Buffer.concat([Buffer.from(`Bcc: ${extra.join(", ")}\r\n`), raw]);
			}
		}

		const mailboxPart = identity.id.split("~")[0];
		const draftsId = `${mailboxPart}~drafts`;
		const blob = await this.jmap.upload(message);
		const accountId = this.jmap.accountId;
		const responses = await this.jmap.call([
			["Email/import", { accountId, emails: { i1: { blobId: blob.blobId, mailboxIds: { [draftsId]: true }, keywords: { $draft: true, $seen: true } } } }, "imp"],
			["EmailSubmission/set", { accountId, create: { s1: { identityId: identity.id, emailId: "#i1" } } }, "sub"],
		]);
		const imported = responses.find((r) => r[2] === "imp")?.[1];
		const submitted = responses.find((r) => r[2] === "sub")?.[1];
		if (imported?.notCreated?.i1) {
			const e = imported.notCreated.i1;
			throw new Reply(e.type === "forbidden" ? 553 : e.type === "tooLarge" ? 552 : 554, `5.6.0 ${e.description ?? e.type}`);
		}
		if (submitted?.notCreated?.s1) {
			const e = submitted.notCreated.s1;
			// o rascunho importado não deve ficar para trás
			const draftId = imported?.created?.i1?.id;
			if (draftId) await this.jmap.one("Email/set", { destroy: [draftId] }).catch(() => {});
			throw new Reply(e.type === "forbidden" ? 550 : 554, `5.0.0 ${e.description ?? e.type}`);
		}
		return submitted?.created?.s1?.id ?? imported?.created?.i1?.id ?? "ok";
	}
}

/** Remove o ponto extra do começo das linhas (RFC 5321 §4.5.2) e normaliza o fim. */
export function unstuff(buf) {
	const text = buf.toString("latin1");
	const out = text.startsWith(".") ? text.slice(1) : text;
	return Buffer.from(out.replace(/\r\n\./g, "\r\n"), "latin1");
}

/** Limite de mensagens por hora por conta (freio contra senha vazada ou programa em laço). */
export class HourlyQuota {
	constructor(limit = 100) {
		this.limit = limit;
		this.hits = new Map();
	}
	take(owner) {
		const key = String(owner).toLowerCase();
		const now = Date.now();
		const list = (this.hits.get(key) ?? []).filter((t) => now - t < 3_600_000);
		if (list.length >= this.limit) {
			this.hits.set(key, list);
			return false;
		}
		list.push(now);
		this.hits.set(key, list);
		return true;
	}
}
