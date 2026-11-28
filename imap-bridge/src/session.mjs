// Uma conexão IMAP: lê comandos, executa e responde. Toda a lógica de mensagens
// está em backend.mjs; aqui fica só o protocolo.

import tls from "node:tls";
import { parseCommand, str, isNil, parseSequenceSet, inRanges } from "./parser.mjs";
import { getSection, imapString, internalDate, mutf7Decode, mutf7Encode } from "./mime.mjs";
import { Account, SYSTEM_FLAGS, mapLimit } from "./backend.mjs";
import { Jmap, JmapAuthError } from "./jmap.mjs";

const CRLF = "\r\n";
const MAX_BAD = 20;

export class ImapSession {
	constructor({ socket, secure, config, store, limiter, log, tlsContext }) {
		this.socket = socket;
		this.secure = secure;
		this.config = config;
		this.store = store;
		this.limiter = limiter;
		this.log = log;
		this.tlsContext = tlsContext;
		this.buf = Buffer.alloc(0);
		this.acked = new Set();
		this.chain = Promise.resolve();
		this.state = "notauth";
		this.account = null;
		this.sel = null;
		this.closed = false;
		this.bad = 0;
		this.lineWaiter = null;
		this.idleDone = null;
		this.ip = socket.remoteAddress ?? "?";
		this.#attach(socket);
		this.#touch();
		this.send(`* OK [CAPABILITY ${this.capability()}] ${config.banner}${CRLF}`);
	}

	// ------------------------------------------------------------------ E/S

	#attach(socket) {
		this.onData = (chunk) => {
			this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
			this.#touch();
			this.#pump();
		};
		socket.on("data", this.onData);
		socket.on("error", () => this.close());
		socket.on("close", () => this.close());
		socket.setNoDelay?.(true);
	}

	#touch() {
		clearTimeout(this.timer);
		if (this.closed) return;
		const ms = this.idleDone ? this.config.idleTimeoutMs : this.state === "notauth" ? 60_000 : this.config.timeoutMs;
		this.timer = setTimeout(() => {
			this.send(`* BYE Tempo esgotado${CRLF}`);
			this.close();
		}, ms);
	}

	send(data) {
		if (this.closed || this.socket.destroyed) return;
		this.socket.write(data);
	}

	close() {
		if (this.closed) return;
		this.closed = true;
		clearTimeout(this.timer);
		this.idleDone?.();
		this.lineWaiter?.(null);
		if (this.account) this.limiter.release(this.account.user);
		try {
			this.socket.destroy();
		} catch {}
		this.log("desconectou", { ip: this.ip, usuario: this.account?.user });
	}

	capability() {
		const base = "IMAP4rev1 LITERAL+ ID IDLE MOVE UIDPLUS NAMESPACE UNSELECT CHILDREN SPECIAL-USE ENABLE";
		return this.secure ? `${base} AUTH=PLAIN` : `${base} STARTTLS LOGINDISABLED`;
	}

	#pump() {
		if (this.pumping) return;
		this.pumping = true;
		try {
			for (;;) {
				if (this.closed) return;
				if (this.lineWaiter || this.idleDone) {
					const nl = this.buf.indexOf(0x0a);
					if (nl < 0) return;
					const line = this.buf.subarray(0, nl + 1).toString("utf8").replace(/\r?\n$/, "");
					this.buf = this.buf.subarray(nl + 1);
					if (this.lineWaiter) {
						const w = this.lineWaiter;
						this.lineWaiter = null;
						w(line);
					} else if (line.trim().toUpperCase() === "DONE") {
						this.idleDone();
					}
					continue;
				}
				const r = parseCommand(this.buf, 0, this.acked);
				if (r.status === "need") {
					if (r.ack !== null && r.ack !== undefined && !this.acked.has(r.ack)) {
						this.acked.add(r.ack);
						this.send(`+ Pode enviar${CRLF}`);
					}
					return;
				}
				if (r.status === "error") {
					this.buf = this.buf.subarray(r.end);
					this.acked.clear();
					this.send(`${r.tag || "*"} BAD ${r.message}${CRLF}`);
					if (++this.bad > MAX_BAD) {
						this.send(`* BYE Comandos invalidos demais${CRLF}`);
						this.close();
					}
					continue;
				}
				this.buf = this.buf.subarray(r.end);
				this.acked.clear();
				this.chain = this.chain.then(() => this.#run(r.cmd)).catch((e) => this.log("erro", { erro: String(e?.stack ?? e) }));
			}
		} finally {
			this.pumping = false;
		}
	}

	#readLine() {
		return new Promise((resolve) => {
			this.lineWaiter = resolve;
			this.#pump();
		});
	}

	// ------------------------------------------------------------- despacho

	async #run(cmd) {
		if (this.closed) return;
		const { tag, name, args } = cmd;
		try {
			const handler = this.#handlers()[name];
			if (!handler) return this.#reply(tag, "BAD", `Comando desconhecido: ${name}`);
			const needs = HANDLER_STATE[name] ?? "any";
			if (needs === "auth" && this.state === "notauth") return this.#reply(tag, "NO", "Entre primeiro (LOGIN)");
			if (needs === "selected" && this.state !== "selected") return this.#reply(tag, "BAD", "Selecione uma pasta primeiro");
			if (needs === "notauth" && this.state !== "notauth") return this.#reply(tag, "BAD", "Ja autenticado");
			await handler.call(this, tag, args, name);
		} catch (error) {
			if (error instanceof JmapAuthError) {
				this.send(`* BYE Credenciais revogadas${CRLF}`);
				return this.close();
			}
			if (error instanceof UserError) return this.#reply(tag, error.kind ?? "NO", error.message, error.code);
			this.log("erro", { comando: name, erro: String(error?.message ?? error) });
			this.#reply(tag, "NO", "Falha temporaria no servidor", "UNAVAILABLE");
		}
	}

	#reply(tag, status, text, code = null) {
		this.send(`${tag} ${status} ${code ? `[${code}] ` : ""}${text}${CRLF}`);
	}

	#handlers() {
		return this.handlerTable ?? (this.handlerTable = {
			CAPABILITY: this.cmdCapability, NOOP: this.cmdNoop, LOGOUT: this.cmdLogout, STARTTLS: this.cmdStartTls,
			LOGIN: this.cmdLogin, AUTHENTICATE: this.cmdAuthenticate, ID: this.cmdId,
			ENABLE: this.cmdEnable, NAMESPACE: this.cmdNamespace,
			SELECT: this.cmdSelect, EXAMINE: this.cmdSelect, LIST: this.cmdList, LSUB: this.cmdList, STATUS: this.cmdStatus,
			CREATE: this.cmdCreate, DELETE: this.cmdDelete, RENAME: this.cmdRename, SUBSCRIBE: this.cmdOk, UNSUBSCRIBE: this.cmdOk,
			APPEND: this.cmdAppend, IDLE: this.cmdIdle,
			CHECK: this.cmdCheck, CLOSE: this.cmdClose, UNSELECT: this.cmdUnselect, EXPUNGE: this.cmdExpunge, "UID EXPUNGE": this.cmdExpunge,
			SEARCH: this.cmdSearch, "UID SEARCH": this.cmdSearch, FETCH: this.cmdFetch, "UID FETCH": this.cmdFetch,
			STORE: this.cmdStore, "UID STORE": this.cmdStore, COPY: this.cmdCopy, "UID COPY": this.cmdCopy, MOVE: this.cmdCopy, "UID MOVE": this.cmdCopy,
		});
	}

	// ------------------------------------------------------ sem autenticação

	cmdCapability(tag) {
		this.send(`* CAPABILITY ${this.capability()}${CRLF}`);
		this.#reply(tag, "OK", "CAPABILITY completo");
	}

	async cmdNoop(tag) {
		if (this.sel) await this.#refresh();
		this.#reply(tag, "OK", "NOOP completo");
	}

	cmdLogout(tag) {
		this.send(`* BYE Ate logo${CRLF}`);
		this.#reply(tag, "OK", "LOGOUT completo");
		this.socket.end();
	}

	cmdId(tag) {
		this.send(`* ID ("name" "JMB Tecnologia Mail IMAP" "vendor" "JMB Tecnologia")${CRLF}`);
		this.#reply(tag, "OK", "ID completo");
	}

	cmdEnable(tag) {
		this.send(`* ENABLED${CRLF}`);
		this.#reply(tag, "OK", "ENABLE completo");
	}

	cmdNamespace(tag) {
		this.send(`* NAMESPACE (("" "/")) NIL NIL${CRLF}`);
		this.#reply(tag, "OK", "NAMESPACE completo");
	}

	cmdOk(tag) {
		this.#reply(tag, "OK", "Completo");
	}

	async cmdStartTls(tag) {
		if (this.secure) return this.#reply(tag, "BAD", "TLS ja ativo");
		if (!this.tlsContext) return this.#reply(tag, "NO", "TLS indisponivel");
		this.#reply(tag, "OK", "Comece o TLS agora");
		this.socket.removeListener("data", this.onData);
		this.buf = Buffer.alloc(0); // descarta qualquer coisa enviada antes do TLS
		const secureSocket = new tls.TLSSocket(this.socket, { isServer: true, secureContext: this.tlsContext(), ALPNProtocols: ["imap"] });
		secureSocket.on("error", () => this.close());
		this.socket = secureSocket;
		this.secure = true;
		this.#attach(secureSocket);
	}

	async cmdLogin(tag, args) {
		if (!this.secure) return this.#reply(tag, "NO", "Use TLS antes de entrar", "PRIVACYREQUIRED");
		if (args.length !== 2) return this.#reply(tag, "BAD", "LOGIN usuario senha");
		await this.#authenticate(tag, str(args[0]), str(args[1]));
	}

	async cmdAuthenticate(tag, args) {
		if (!this.secure) return this.#reply(tag, "NO", "Use TLS antes de entrar", "PRIVACYREQUIRED");
		if (str(args[0]).toUpperCase() !== "PLAIN") return this.#reply(tag, "NO", "So PLAIN e aceito");
		let encoded = args[1] ? str(args[1]) : null;
		if (encoded === null) {
			this.send(`+ ${CRLF}`);
			encoded = await this.#readLine();
			if (encoded === null) return;
		}
		if (encoded === "*") return this.#reply(tag, "BAD", "Cancelado");
		const parts = Buffer.from(encoded, "base64").toString("utf8").split("\0");
		if (parts.length !== 3) return this.#reply(tag, "BAD", "PLAIN invalido");
		await this.#authenticate(tag, parts[1] || parts[0], parts[2]);
	}

	async #authenticate(tag, user, password) {
		user = user.trim();
		const wait = this.limiter.blockedFor(this.ip, user);
		if (wait > 0) {
			this.log("bloqueado", { ip: this.ip, usuario: user });
			return this.#reply(tag, "NO", "Muitas tentativas. Aguarde alguns minutos.", "AUTHENTICATIONFAILED");
		}
		if (!user || !password) {
			this.limiter.fail(this.ip, user);
			return this.#reply(tag, "NO", "Use seu e-mail como usuario e uma senha de aplicativo", "AUTHENTICATIONFAILED");
		}
		const jmap = new Jmap(this.config.jmapBase, user, password, this.config.fetch);
		try {
			await jmap.connect();
		} catch (error) {
			if (error instanceof JmapAuthError) {
				this.limiter.fail(this.ip, user);
				this.log("login falhou", { ip: this.ip, usuario: user });
				await new Promise((r) => setTimeout(r, 800));
				return this.#reply(tag, "NO", "Usuario ou senha de aplicativo invalidos", "AUTHENTICATIONFAILED");
			}
			this.log("login erro", { ip: this.ip, usuario: user, erro: String(error?.message) });
			return this.#reply(tag, "NO", "Servidor de e-mail indisponivel agora", "UNAVAILABLE");
		}
		if (!this.limiter.acquire(jmap.owner)) return this.#reply(tag, "NO", "Conexoes demais para esta conta", "LIMIT");
		this.limiter.success(this.ip, user);
		this.account = new Account(jmap, this.store, { rawCacheMax: 16 });
		this.account.user = jmap.owner;
		this.state = "auth";
		this.log("login", { ip: this.ip, usuario: user });
		this.#reply(tag, "OK", "Logado", `CAPABILITY ${this.capability()}`);
	}

	// -------------------------------------------------------------- pastas

	async cmdList(tag, args, name) {
		const ref = mutf7Decode(str(args[0]));
		const pattern = mutf7Decode(str(args[1]));
		if (pattern === "") {
			this.send(`* ${name} (\\Noselect) "/" ""${CRLF}`);
			return this.#reply(tag, "OK", `${name} completo`);
		}
		const full = ref + pattern;
		const re = new RegExp(`^${full.split("").map((c) => (c === "*" ? ".*" : c === "%" ? "[^/]*" : c.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))).join("")}$`, "i");
		const list = await this.account.mailboxes(true);
		for (const m of list) {
			if (!re.test(m.name)) continue;
			const hasChildren = list.some((o) => o.name.startsWith(`${m.name}/`));
			const attrs = [...m.attrs, hasChildren ? "\\HasChildren" : "\\HasNoChildren"];
			this.send(`* ${name} (${attrs.join(" ")}) "/" ${imapString(mutf7Encode(m.name)).toString("latin1")}${CRLF}`);
		}
		this.#reply(tag, "OK", `${name} completo`);
	}

	async cmdStatus(tag, args) {
		const m = await this.account.findMailbox(mutf7Decode(str(args[0])));
		if (!m || m.noselect) return this.#reply(tag, "NO", "Pasta inexistente", "NONEXISTENT");
		const fresh = (await this.account.mailboxes(true)).find((x) => x.jid === m.jid) ?? m;
		const items = (args[1]?.v ?? []).map((t) => str(t).toUpperCase());
		const out = [];
		let rows = null;
		if (items.includes("UIDNEXT") || items.includes("UNSEEN")) rows = await this.account.snapshot(m.jid);
		const mb = this.store.mailbox(this.account.id, m.jid);
		for (const item of items) {
			if (item === "MESSAGES") out.push(`MESSAGES ${rows ? rows.length : fresh.total}`);
			else if (item === "RECENT") out.push("RECENT 0");
			else if (item === "UIDNEXT") out.push(`UIDNEXT ${this.store.uidnext(this.account.id, m.jid)}`);
			else if (item === "UIDVALIDITY") out.push(`UIDVALIDITY ${mb.uidvalidity}`);
			else if (item === "UNSEEN") out.push(`UNSEEN ${rows ? rows.filter((r) => !r.jflags.has("\\Seen")).length : fresh.unread}`);
		}
		this.send(`* STATUS ${imapString(mutf7Encode(m.name)).toString("latin1")} (${out.join(" ")})${CRLF}`);
		this.#reply(tag, "OK", "STATUS completo");
	}

	async cmdCreate(tag, args) {
		const name = mutf7Decode(str(args[0])).replace(/\/$/, "");
		if (await this.account.findMailbox(name)) return this.#reply(tag, "NO", "A pasta ja existe", "ALREADYEXISTS");
		try {
			await this.account.createFolder(name);
		} catch (error) {
			return this.#reply(tag, "NO", String(error.message), "CANNOT");
		}
		this.#reply(tag, "OK", "Pasta criada");
	}

	async cmdDelete(tag, args) {
		const m = await this.account.findMailbox(mutf7Decode(str(args[0])));
		if (!m || m.noselect) return this.#reply(tag, "NO", "Pasta inexistente", "NONEXISTENT");
		if (!m.folder) return this.#reply(tag, "NO", "Pastas do sistema nao podem ser apagadas", "CANNOT");
		try {
			await this.account.deleteFolder(m);
		} catch (error) {
			return this.#reply(tag, "NO", String(error.message), "CANNOT");
		}
		if (this.sel?.jid === m.jid) this.sel = null, (this.state = "auth");
		this.#reply(tag, "OK", "Pasta apagada");
	}

	async cmdRename(tag, args) {
		const m = await this.account.findMailbox(mutf7Decode(str(args[0])));
		if (!m || m.noselect) return this.#reply(tag, "NO", "Pasta inexistente", "NONEXISTENT");
		if (!m.folder) return this.#reply(tag, "NO", "Pastas do sistema nao podem ser renomeadas", "CANNOT");
		try {
			await this.account.renameFolder(m, mutf7Decode(str(args[1])));
		} catch (error) {
			return this.#reply(tag, "NO", String(error.message), "CANNOT");
		}
		this.#reply(tag, "OK", "Pasta renomeada");
	}

	// -------------------------------------------------------------- seleção

	async cmdSelect(tag, args, name) {
		this.sel = null;
		if (this.state === "selected") this.state = "auth";
		const m = await this.account.findMailbox(mutf7Decode(str(args[0])));
		if (!m || m.noselect) return this.#reply(tag, "NO", "Pasta inexistente", "NONEXISTENT");
		const msgs = await this.account.snapshot(m.jid);
		const mb = this.store.mailbox(this.account.id, m.jid);
		const readOnly = name === "EXAMINE" || m.rights?.mayAddItems === false;
		this.sel = { name: m.name, jid: m.jid, msgs, readOnly, uidvalidity: mb.uidvalidity, role: m.role, rights: m.rights, meta: null, lastState: null };
		this.state = "selected";
		const firstUnseen = msgs.findIndex((x) => !x.jflags.has("\\Seen"));
		this.send(`* FLAGS (${SYSTEM_FLAGS.join(" ")})${CRLF}`);
		this.send(`* ${msgs.length} EXISTS${CRLF}* 0 RECENT${CRLF}`);
		this.send(`* OK [PERMANENTFLAGS (${readOnly ? "" : `${SYSTEM_FLAGS.join(" ")} \\*`})] Flags permitidas${CRLF}`);
		this.send(`* OK [UIDVALIDITY ${mb.uidvalidity}] UIDs validos${CRLF}`);
		this.send(`* OK [UIDNEXT ${this.store.uidnext(this.account.id, m.jid)}] Proximo UID${CRLF}`);
		if (firstUnseen >= 0) this.send(`* OK [UNSEEN ${firstUnseen + 1}] Primeira nao lida${CRLF}`);
		this.#reply(tag, "OK", `${name} completo`, readOnly ? "READ-ONLY" : "READ-WRITE");
	}

	cmdUnselect(tag) {
		this.sel = null;
		this.state = "auth";
		this.#reply(tag, "OK", "UNSELECT completo");
	}

	async cmdCheck(tag) {
		await this.#refresh();
		this.#reply(tag, "OK", "CHECK completo");
	}

	async cmdClose(tag) {
		if (!this.sel.readOnly) await this.#expunge(null, true);
		this.sel = null;
		this.state = "auth";
		this.#reply(tag, "OK", "CLOSE completo");
	}

	// -------------------------------------------------------------- sincronia

	#flagsOf(m) {
		return [...m.jflags, ...m.lflags];
	}

	/** Relê a pasta e avisa o cliente do que mudou (EXPUNGE, EXISTS, FETCH de flags). */
	async #refresh() {
		const sel = this.sel;
		if (!sel) return;
		const fresh = await this.account.snapshot(sel.jid);
		this.#applyFresh(sel, fresh);
	}

	#applyFresh(sel, fresh) {
		const freshByEid = new Map(fresh.map((m) => [m.eid, m]));
		const old = sel.msgs;
		let removed = 0;
		const survivors = [];
		old.forEach((m, i) => {
			if (!freshByEid.has(m.eid)) {
				this.send(`* ${i + 1 - removed} EXPUNGE${CRLF}`);
				removed++;
			} else survivors.push(m);
		});
		const oldFlags = new Map(survivors.map((m) => [m.eid, this.#flagsOf(m).sort().join(" ")]));
		sel.msgs = fresh;
		if (fresh.length !== old.length - removed) this.send(`* ${fresh.length} EXISTS${CRLF}* 0 RECENT${CRLF}`);
		fresh.forEach((m, i) => {
			const before = oldFlags.get(m.eid);
			if (before !== undefined && before !== this.#flagsOf(m).sort().join(" ")) {
				this.send(`* ${i + 1} FETCH (UID ${m.uid} FLAGS (${this.#flagsOf(m).join(" ")}))${CRLF}`);
			}
		});
	}

	async cmdIdle(tag) {
		this.send(`+ idling${CRLF}`);
		let finished = false;
		const done = new Promise((resolve) => (this.idleDone = () => { finished = true; resolve(); }));
		this.#touch();
		let state = await this.account.emailState().catch(() => null);
		const loop = (async () => {
			while (!this.closed && !finished) {
				await Promise.race([done, new Promise((r) => setTimeout(r, this.config.idlePollMs))]);
				if (finished || this.closed) break;
				try {
					const now = await this.account.emailState();
					if (now === null || now !== state) {
						state = now;
						await this.#refresh();
					}
				} catch (error) {
					if (error instanceof JmapAuthError) throw error;
				}
			}
		})();
		await Promise.race([done, loop]);
		this.idleDone = null;
		this.#touch();
		this.#reply(tag, "OK", "IDLE terminado");
	}

	// ----------------------------------------------------------- resolução

	/** Converte "1:3,5" (ou UIDs) em lista de índices do snapshot. */
	#resolve(setText, byUid) {
		const msgs = this.sel.msgs;
		if (msgs.length === 0) return [];
		const max = byUid ? msgs[msgs.length - 1].uid : msgs.length;
		const ranges = parseSequenceSet(setText, max);
		if (!ranges) throw new UserError("Conjunto de mensagens invalido", "BAD");
		const out = [];
		msgs.forEach((m, i) => {
			if (inRanges(ranges, byUid ? m.uid : i + 1)) out.push(i);
		});
		return out;
	}

	// ---------------------------------------------------------------- FETCH

	async cmdFetch(tag, args, name) {
		const byUid = name.startsWith("UID");
		const indices = this.#resolve(str(args[0]), byUid);
		let items = [];
		const spec = args[1];
		if (spec.t === "l") items = spec.v.map((t) => str(t));
		else {
			const macro = str(spec).toUpperCase();
			if (macro === "ALL") items = ["FLAGS", "INTERNALDATE", "RFC822.SIZE", "ENVELOPE"];
			else if (macro === "FAST") items = ["FLAGS", "INTERNALDATE", "RFC822.SIZE"];
			else if (macro === "FULL") items = ["FLAGS", "INTERNALDATE", "RFC822.SIZE", "ENVELOPE", "BODY"];
			else items = [str(spec)];
		}
		const parsed = items.map((raw) => parseFetchItem(raw));
		if (parsed.some((p) => !p)) return this.#reply(tag, "BAD", "Item de FETCH desconhecido");
		if (byUid && !parsed.some((p) => p.kind === "UID")) parsed.push({ kind: "UID" });

		const needsMeta = parsed.some((p) => ["RFC822.SIZE", "ENVELOPE", "BODYSTRUCTURE", "BODY", "HEADER", "BODYSECTION"].includes(p.kind) || p.kind === "RFC822" || p.kind === "RFC822.HEADER" || p.kind === "RFC822.TEXT");
		const needsRaw = parsed.some((p) => p.kind === "RFC822" || p.kind === "RFC822.TEXT" || (p.kind === "BODYSECTION" && !headerOnly(p.section)));
		const marksSeen = !this.sel.readOnly && parsed.some((p) => (p.kind === "RFC822" || p.kind === "RFC822.TEXT" || p.kind === "BODYSECTION") && !p.peek);

		const sel = this.sel;
		const metas = new Map();
		if (needsMeta) {
			await mapLimit(indices, 6, async (i) => {
				const m = await this.account.meta(sel.msgs[i].eid);
				if (m) metas.set(sel.msgs[i].eid, m);
			});
		}
		const seenChanges = [];
		for (const i of indices) {
			const msg = sel.msgs[i];
			const meta = metas.get(msg.eid);
			if (needsMeta && !meta) continue; // sumiu no meio do caminho
			let raw = null;
			if (needsRaw) {
				raw = await this.account.raw(msg.eid);
				if (!raw) continue;
			}
			if (marksSeen && !msg.jflags.has("\\Seen")) {
				msg.jflags.add("\\Seen");
				seenChanges.push({ eid: msg.eid, seen: true });
				if (!parsed.some((p) => p.kind === "FLAGS")) parsed.push({ kind: "FLAGS" });
			}
			const parts = [];
			for (const p of parsed) parts.push(this.#fetchItem(p, msg, meta, raw));
			const out = [Buffer.from(`* ${i + 1} FETCH (`)];
			parts.forEach((part, k) => {
				if (k) out.push(Buffer.from(" "));
				out.push(part);
			});
			out.push(Buffer.from(`)${CRLF}`));
			this.send(Buffer.concat(out));
		}
		if (seenChanges.length) this.account.setKeywords(seenChanges).catch((e) => this.log("erro", { erro: `marcar lida: ${e.message}` }));
		this.#reply(tag, "OK", "FETCH completo");
	}

	#fetchItem(p, msg, meta, raw) {
		switch (p.kind) {
			case "UID":
				return Buffer.from(`UID ${msg.uid}`);
			case "FLAGS":
				return Buffer.from(`FLAGS (${this.#flagsOf(msg).join(" ")})`);
			case "INTERNALDATE":
				return Buffer.from(`INTERNALDATE "${internalDate(msg.idate || Date.now())}"`);
			case "RFC822.SIZE":
				return Buffer.from(`RFC822.SIZE ${meta.size}`);
			case "ENVELOPE":
				return Buffer.concat([Buffer.from("ENVELOPE "), Buffer.from(meta.tree.env, "base64")]);
			case "BODYSTRUCTURE":
				return Buffer.concat([Buffer.from("BODYSTRUCTURE "), Buffer.from(meta.tree.bs, "base64")]);
			case "BODY":
				return Buffer.concat([Buffer.from("BODY "), Buffer.from(meta.tree.bb, "base64")]);
			case "RFC822.HEADER":
				return literalItem("RFC822.HEADER", meta.hdr, p);
			case "RFC822":
				return literalItem("RFC822", raw, p);
			case "RFC822.TEXT": {
				const root = meta.tree.part;
				return literalItem("RFC822.TEXT", raw.subarray(root.body[0], root.body[1]), p);
			}
			case "BODYSECTION": {
				const buf = headerOnly(p.section) ? meta.hdr : raw;
				const slice = getSection(buf, meta.tree.part, p.section);
				return literalItem(`BODY[${p.section}]`, slice ?? Buffer.alloc(0), p);
			}
			default:
				return Buffer.from("");
		}
	}

	// ---------------------------------------------------------------- STORE

	async cmdStore(tag, args, name) {
		const byUid = name.startsWith("UID");
		const indices = this.#resolve(str(args[0]), byUid);
		const what = str(args[1]).toUpperCase();
		const m = what.match(/^([+-]?)FLAGS(\.SILENT)?$/);
		if (!m) return this.#reply(tag, "BAD", "STORE invalido");
		if (this.sel.readOnly) return this.#reply(tag, "NO", "Pasta somente leitura", "READ-ONLY");
		const mode = m[1] || "=";
		const silent = !!m[2];
		const given = (args[2].t === "l" ? args[2].v.map((t) => str(t)) : [str(args[2])]).map(canonicalFlag);
		const sel = this.sel;
		const serverChanges = [];
		for (const i of indices) {
			const msg = sel.msgs[i];
			const before = new Set([...msg.jflags, ...msg.lflags]);
			let after;
			if (mode === "=") after = new Set(given);
			else if (mode === "+") after = new Set([...before, ...given]);
			else after = new Set([...before].filter((f) => !given.includes(f)));
			// \Draft é do servidor (status do rascunho); o resto vai para o estado local
			const wantSeen = after.has("\\Seen");
			const wantFlag = after.has("\\Flagged");
			const change = { eid: msg.eid };
			if (wantSeen !== msg.jflags.has("\\Seen")) change.seen = wantSeen;
			if (wantFlag !== msg.jflags.has("\\Flagged")) change.flagged = wantFlag;
			if (change.seen !== undefined || change.flagged !== undefined) serverChanges.push(change);
			const local = new Set([...after].filter((f) => f !== "\\Seen" && f !== "\\Flagged" && f !== "\\Draft"));
			if ([...local].sort().join(" ") !== [...msg.lflags].sort().join(" ")) {
				msg.lflags = local;
				this.store.setLocalFlags(this.account.id, sel.jid, msg.eid, local);
			}
		}
		const failed = serverChanges.length ? await this.account.setKeywords(serverChanges) : new Set();
		for (const c of serverChanges) {
			if (failed.has(c.eid)) continue;
			const msg = sel.msgs.find((x) => x.eid === c.eid);
			if (c.seen !== undefined) c.seen ? msg.jflags.add("\\Seen") : msg.jflags.delete("\\Seen");
			if (c.flagged !== undefined) c.flagged ? msg.jflags.add("\\Flagged") : msg.jflags.delete("\\Flagged");
		}
		if (!silent) {
			for (const i of indices) {
				const msg = sel.msgs[i];
				this.send(`* ${i + 1} FETCH (${byUid ? `UID ${msg.uid} ` : ""}FLAGS (${this.#flagsOf(msg).join(" ")}))${CRLF}`);
			}
		}
		this.#reply(tag, "OK", "STORE completo");
	}

	// ------------------------------------------------------------ EXPUNGE

	async cmdExpunge(tag, args, name) {
		if (this.sel.readOnly) return this.#reply(tag, "NO", "Pasta somente leitura", "READ-ONLY");
		let only = null;
		if (name === "UID EXPUNGE") only = new Set(this.#resolve(str(args[0]), true));
		await this.#expunge(only, false);
		this.#reply(tag, "OK", "EXPUNGE completo");
	}

	async #expunge(onlyIndices, silent) {
		const sel = this.sel;
		const victims = sel.msgs.map((m, i) => ({ m, i })).filter(({ m, i }) => m.lflags.has("\\Deleted") && (!onlyIndices || onlyIndices.has(i)));
		if (!victims.length) return;
		const destroyed = await this.account.destroy(victims.map((v) => v.m.eid));
		let removed = 0;
		const gone = new Set();
		for (const { m, i } of victims) {
			if (!destroyed.has(m.eid)) continue;
			gone.add(m.eid);
			this.store.forgetEmail(this.account.id, sel.jid, m.eid);
			if (!silent) this.send(`* ${i + 1 - removed} EXPUNGE${CRLF}`);
			removed++;
		}
		sel.msgs = sel.msgs.filter((m) => !gone.has(m.eid));
		this.account.invalidateMailboxes();
	}

	// --------------------------------------------------------- COPY / MOVE

	async cmdCopy(tag, args, name) {
		const byUid = name.startsWith("UID");
		const isMove = name.endsWith("MOVE");
		const indices = this.#resolve(str(args[0]), byUid);
		const dest = await this.account.findMailbox(mutf7Decode(str(args[1])));
		if (!dest || dest.noselect) return this.#reply(tag, "NO", "Pasta de destino inexistente", "TRYCREATE");
		if (dest.jid === this.sel.jid) return this.#reply(tag, "NO", "Origem e destino sao iguais");
		if (isMove && this.sel.readOnly) return this.#reply(tag, "NO", "Pasta somente leitura", "READ-ONLY");
		const sel = this.sel;
		const chosen = indices.map((i) => sel.msgs[i]);
		if (!chosen.length) return this.#reply(tag, "OK", "Nada a fazer");
		const { moved, failed } = await this.account.move(chosen.map((m) => m.eid), dest.jid);
		if (moved.size === 0) return this.#reply(tag, "NO", [...failed.values()][0] ?? "Nao foi possivel mover", "CANNOT");
		const srcUids = [];
		const dstUids = [];
		for (const m of chosen) {
			if (!moved.has(m.eid)) continue;
			srcUids.push(m.uid);
			dstUids.push(this.store.assign(this.account.id, dest.jid, m.eid));
		}
		const destMb = this.store.mailbox(this.account.id, dest.jid);
		const code = `COPYUID ${destMb.uidvalidity} ${srcUids.join(",")} ${dstUids.join(",")}`;
		// No JMB Mail a mensagem só existe numa pasta: COPY também tira da origem.
		let removed = 0;
		const gone = new Set(moved);
		sel.msgs.forEach((m, i) => {
			if (gone.has(m.eid)) {
				this.store.forgetEmail(this.account.id, sel.jid, m.eid);
				this.send(`${isMove && removed === 0 ? `* OK [${code}] Movido${CRLF}` : ""}* ${i + 1 - removed} EXPUNGE${CRLF}`);
				removed++;
			}
		});
		sel.msgs = sel.msgs.filter((m) => !gone.has(m.eid));
		this.account.invalidateMailboxes();
		this.#reply(tag, "OK", isMove ? "MOVE completo" : "COPY completo", isMove ? null : code);
	}

	// -------------------------------------------------------------- APPEND

	async cmdAppend(tag, args) {
		const m = await this.account.findMailbox(mutf7Decode(str(args[0])));
		if (!m || m.noselect) return this.#reply(tag, "NO", "Pasta inexistente", "TRYCREATE");
		const literal = args[args.length - 1];
		if (!literal?.raw) return this.#reply(tag, "BAD", "APPEND precisa da mensagem");
		const flagsArg = args.find((a) => a.t === "l");
		const flags = (flagsArg?.v ?? []).map((t) => canonicalFlag(str(t)));
		const dateArg = args.slice(1, -1).find((a) => a.t === "s" && !a.raw);
		const date = dateArg ? new Date(str(dateArg)) : null;
		if (m.role !== "drafts") {
			return this.#reply(tag, "NO", "O JMB Mail so aceita guardar rascunhos por IMAP. Mensagens enviadas ja ficam em Enviados sozinhas.", "CANNOT");
		}
		try {
			await this.account.importDraft(literal.raw, m.jid, { seen: flags.includes("\\Seen"), flagged: flags.includes("\\Flagged"), date: date && !Number.isNaN(date.getTime()) ? date.toISOString() : null });
		} catch (error) {
			return this.#reply(tag, "NO", String(error.message), "CANNOT");
		}
		this.account.invalidateMailboxes();
		if (this.sel?.jid === m.jid) await this.#refresh();
		this.#reply(tag, "OK", "APPEND completo");
	}

	// -------------------------------------------------------------- SEARCH

	async cmdSearch(tag, args, name) {
		const byUid = name.startsWith("UID");
		const sel = this.sel;
		let list = args;
		if (list[0] && str(list[0]).toUpperCase() === "CHARSET") list = list.slice(2);
		if (!list.length) return this.#reply(tag, "BAD", "SEARCH precisa de criterios");
		const ctx = { sel, meta: null };
		const need = JSON.stringify(list).match(/"(FROM|TO|CC|BCC|SUBJECT|SINCE|BEFORE|ON|SENTSINCE|SENTBEFORE|SENTON|LARGER|SMALLER)"/i);
		if (need && sel.msgs.length) {
			sel.meta ??= new Map();
			const missing = sel.msgs.filter((m) => !sel.meta.has(m.eid)).map((m) => m.eid);
			if (missing.length) for (const [id, v] of await this.account.searchMeta(missing)) sel.meta.set(id, v);
		}
		const all = new Set(sel.msgs.map((_, i) => i));
		let result;
		try {
			result = await this.#searchExpr(list, ctx, all);
		} catch (error) {
			if (error instanceof UserError) return this.#reply(tag, "BAD", error.message);
			throw error;
		}
		const nums = [...result].sort((a, b) => a - b).map((i) => (byUid ? sel.msgs[i].uid : i + 1));
		this.send(`* SEARCH${nums.length ? ` ${nums.join(" ")}` : ""}${CRLF}`);
		this.#reply(tag, "OK", "SEARCH completo");
	}

	/** Lista de critérios (AND implícito) -> conjunto de índices. */
	async #searchExpr(tokens, ctx, all) {
		let result = new Set(all);
		let i = 0;
		while (i < tokens.length) {
			const [set, used] = await this.#searchKey(tokens, i, ctx, all);
			result = new Set([...result].filter((x) => set.has(x)));
			i += used;
		}
		return result;
	}

	async #searchKey(tokens, i, ctx, all) {
		const t = tokens[i];
		if (t.t === "l") return [await this.#searchExpr(t.v, ctx, all), 1];
		const key = str(t).toUpperCase();
		const sel = ctx.sel;
		const msgs = sel.msgs;
		const filter = (fn) => new Set([...all].filter((idx) => fn(msgs[idx], idx)));
		const arg = (n = 1) => {
			if (!tokens[i + n]) throw new UserError(`${key} precisa de argumento`, "BAD");
			return str(tokens[i + n]);
		};
		const meta = (m) => sel.meta?.get(m.eid) ?? {};
		const addrText = (list) => (list ?? []).map((a) => `${a.name ?? ""} ${a.email ?? ""}`).join(" ").toLowerCase();
		const dateKey = (name, fn) => {
			const d = new Date(arg());
			if (Number.isNaN(d.getTime())) throw new UserError("Data invalida", "BAD");
			const day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
			return [filter((m) => fn(m.idate, day)), 2];
		};
		switch (key) {
			case "ALL": return [all, 1];
			case "SEEN": return [filter((m) => m.jflags.has("\\Seen")), 1];
			case "UNSEEN": return [filter((m) => !m.jflags.has("\\Seen")), 1];
			case "FLAGGED": return [filter((m) => m.jflags.has("\\Flagged")), 1];
			case "UNFLAGGED": return [filter((m) => !m.jflags.has("\\Flagged")), 1];
			case "DRAFT": return [filter((m) => m.jflags.has("\\Draft")), 1];
			case "UNDRAFT": return [filter((m) => !m.jflags.has("\\Draft")), 1];
			case "ANSWERED": return [filter((m) => m.lflags.has("\\Answered")), 1];
			case "UNANSWERED": return [filter((m) => !m.lflags.has("\\Answered")), 1];
			case "DELETED": return [filter((m) => m.lflags.has("\\Deleted")), 1];
			case "UNDELETED": return [filter((m) => !m.lflags.has("\\Deleted")), 1];
			case "NEW": case "RECENT": return [new Set(), 1];
			case "OLD": return [all, 1];
			case "KEYWORD": return [filter((m) => m.lflags.has(arg())), 2];
			case "UNKEYWORD": return [filter((m) => !m.lflags.has(arg())), 2];
			case "FROM": { const v = arg().toLowerCase(); return [filter((m) => addrText(meta(m).from).includes(v)), 2]; }
			case "TO": { const v = arg().toLowerCase(); return [filter((m) => addrText(meta(m).to).includes(v)), 2]; }
			case "CC": { const v = arg().toLowerCase(); return [filter((m) => addrText(meta(m).cc).includes(v)), 2]; }
			case "BCC": { const v = arg().toLowerCase(); return [filter((m) => addrText(meta(m).bcc).includes(v)), 2]; }
			case "SUBJECT": { const v = arg().toLowerCase(); return [filter((m) => String(meta(m).subject ?? "").toLowerCase().includes(v)), 2]; }
			case "BODY": case "TEXT": {
				const ids = await this.account.serverTextSearch(sel.jid, key === "BODY" ? "body" : "text", arg());
				return [filter((m) => ids.has(m.eid)), 2];
			}
			case "HEADER": {
				const field = arg(1).toLowerCase();
				const value = arg(2).toLowerCase();
				if (field === "subject" || field === "from" || field === "to" || field === "cc") {
					const get = (m) => (field === "subject" ? String(meta(m).subject ?? "") : addrText(meta(m)[field]));
					return [filter((m) => get(m).toLowerCase().includes(value)), 3];
				}
				return [new Set(), 3];
			}
			case "SINCE": case "SENTSINCE": return dateKey(key, (d, day) => d >= day);
			case "BEFORE": case "SENTBEFORE": return dateKey(key, (d, day) => d < day);
			case "ON": case "SENTON": return dateKey(key, (d, day) => d >= day && d < day + 86_400_000);
			case "LARGER": { const n = Number(arg()); return [filter((m) => (meta(m).size ?? 0) > n), 2]; }
			case "SMALLER": { const n = Number(arg()); return [filter((m) => (meta(m).size ?? 0) < n), 2]; }
			case "UID": {
				const ranges = parseSequenceSet(arg(), msgs.length ? msgs[msgs.length - 1].uid : 0);
				if (!ranges) throw new UserError("Conjunto invalido", "BAD");
				return [filter((m) => inRanges(ranges, m.uid)), 2];
			}
			case "NOT": {
				const [inner, used] = await this.#searchKey(tokens, i + 1, ctx, all);
				return [new Set([...all].filter((x) => !inner.has(x))), 1 + used];
			}
			case "OR": {
				const [a, ua] = await this.#searchKey(tokens, i + 1, ctx, all);
				const [b, ub] = await this.#searchKey(tokens, i + 1 + ua, ctx, all);
				return [new Set([...a, ...b]), 1 + ua + ub];
			}
			default: {
				const ranges = parseSequenceSet(key, msgs.length);
				if (ranges) return [filter((_, idx) => inRanges(ranges, idx + 1)), 1];
				throw new UserError(`Criterio de busca desconhecido: ${key}`, "BAD");
			}
		}
	}
}

// ---------------------------------------------------------------------------

class UserError extends Error {
	constructor(message, kind = "NO", code = null) {
		super(message);
		this.kind = kind;
		this.code = code;
	}
}

const HANDLER_STATE = {
	LOGIN: "notauth", AUTHENTICATE: "notauth", STARTTLS: "notauth",
	SELECT: "auth", EXAMINE: "auth", LIST: "auth", LSUB: "auth", STATUS: "auth", CREATE: "auth", DELETE: "auth", RENAME: "auth",
	SUBSCRIBE: "auth", UNSUBSCRIBE: "auth", APPEND: "auth", IDLE: "auth", NAMESPACE: "auth", ENABLE: "auth",
	CHECK: "selected", CLOSE: "selected", UNSELECT: "selected", EXPUNGE: "selected", "UID EXPUNGE": "selected",
	SEARCH: "selected", "UID SEARCH": "selected", FETCH: "selected", "UID FETCH": "selected",
	STORE: "selected", "UID STORE": "selected", COPY: "selected", "UID COPY": "selected", MOVE: "selected", "UID MOVE": "selected",
};

function canonicalFlag(flag) {
	const lower = flag.toLowerCase();
	const known = SYSTEM_FLAGS.find((f) => f.toLowerCase() === lower);
	return known ?? flag;
}

function headerOnly(section) {
	const s = section.trim().toUpperCase();
	return s === "HEADER" || s.startsWith("HEADER.FIELDS");
}

/** "BODY.PEEK[1.2]<0.100>" -> { kind: "BODYSECTION", section, peek, partial } */
function parseFetchItem(raw) {
	const up = raw.toUpperCase();
	if (["UID", "FLAGS", "INTERNALDATE", "RFC822.SIZE", "ENVELOPE", "BODYSTRUCTURE", "RFC822", "RFC822.HEADER", "RFC822.TEXT"].includes(up)) {
		return { kind: up, peek: up === "RFC822.HEADER" };
	}
	if (up === "BODY") return { kind: "BODY" };
	const m = raw.match(/^BODY(\.PEEK)?\[(.*)\](?:<(\d+)(?:\.(\d+))?>)?$/is);
	if (m) return { kind: "BODYSECTION", peek: !!m[1], section: m[2], origin: m[3] !== undefined ? Number(m[3]) : null, length: m[4] !== undefined ? Number(m[4]) : null };
	return null;
}

/** `LABEL {n}\r\nbytes` com recorte parcial (<origem.tamanho>) quando pedido. */
function literalItem(label, buf, p) {
	let body = buf;
	let name = label;
	if (p.origin !== null && p.origin !== undefined) {
		body = buf.subarray(Math.min(p.origin, buf.length), p.length !== null ? Math.min(p.origin + p.length, buf.length) : buf.length);
		name = `${label}<${p.origin}>`;
	}
	return Buffer.concat([Buffer.from(`${name} {${body.length}}\r\n`), body]);
}
