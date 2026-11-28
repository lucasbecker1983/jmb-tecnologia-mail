// Tradução entre o modelo IMAP (pastas com UIDs, flags) e o JMAP do JMB Mail.
//
// Regras do JMB Mail que moldam o IMAP:
//  - cada mensagem fica em UMA pasta só; COPY, na prática, move;
//  - só \Seen, \Flagged e \Draft são guardados no servidor; \Answered, \Deleted
//    e flags livres ficam no estado local da ponte;
//  - apagar (Email/set destroy) manda para a Lixeira e, de dentro da Lixeira, apaga de vez;
//  - Email/import só cria rascunhos.

import { analyze } from "./mime.mjs";

export const ROLE_NAMES = { inbox: "INBOX", drafts: "Drafts", sent: "Sent", archive: "Archive", junk: "Spam", trash: "Trash" };
const ROLE_ATTR = { drafts: "\\Drafts", sent: "\\Sent", archive: "\\Archive", junk: "\\Junk", trash: "\\Trash" };

export const SYSTEM_FLAGS = ["\\Seen", "\\Answered", "\\Flagged", "\\Deleted", "\\Draft"];

/** "Nome <a@b.com>" -> "a@b.com" */
function addressOf(name) {
	const m = String(name).match(/<([^>]+)>\s*$/);
	return (m ? m[1] : String(name)).trim();
}

export async function mapLimit(items, limit, fn) {
	const results = new Array(items.length);
	let next = 0;
	const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
		while (next < items.length) {
			const i = next++;
			results[i] = await fn(items[i], i);
		}
	});
	await Promise.all(workers);
	return results;
}

export class Account {
	constructor(jmap, store, opts = {}) {
		this.jmap = jmap;
		this.store = store;
		this.id = jmap.accountId;
		this.user = jmap.user;
		this.rawCache = new Map(); // eid -> Buffer (LRU curto)
		this.rawCacheMax = opts.rawCacheMax ?? 16;
		this.listCache = null;
		this.inflight = new Map();
	}

	// ---------------------------------------------------------------- pastas

	invalidateMailboxes() {
		this.listCache = null;
	}

	/** Lista de pastas IMAP: [{ name, jid, role, attrs[], noselect, rights, total, unread, accountJid, folder }] */
	async mailboxes(force = false) {
		if (!force && this.listCache && Date.now() - this.listCache.at < 15_000) return this.listCache.list;
		const res = await this.jmap.one("Mailbox/get", {});
		const all = res.list ?? [];
		const roots = all.filter((m) => m.parentId == null).sort((a, b) => a.sortOrder - b.sortOrder);
		const list = [];
		roots.forEach((root, index) => {
			const primary = index === 0;
			const prefix = primary ? "" : `${addressOf(root.name)}/`;
			if (!primary) {
				list.push({ name: addressOf(root.name), jid: null, role: null, attrs: ["\\Noselect"], noselect: true, rights: root.myRights, accountJid: root.id, total: 0, unread: 0 });
			}
			const children = all.filter((m) => m.parentId === root.id).sort((a, b) => a.sortOrder - b.sortOrder);
			for (const child of children) {
				const system = !!child.role;
				const base = system ? ROLE_NAMES[child.role] ?? child.name : child.name;
				list.push({
					name: prefix + base,
					jid: child.id,
					role: child.role ?? null,
					attrs: [ROLE_ATTR[child.role]].filter(Boolean),
					noselect: false,
					rights: child.myRights ?? {},
					accountJid: root.id,
					folder: !system,
					total: child.totalEmails ?? 0,
					unread: child.unreadEmails ?? 0,
				});
			}
		});
		this.listCache = { at: Date.now(), list };
		return list;
	}

	async findMailbox(name) {
		const upper = name.toUpperCase() === "INBOX" ? "INBOX" : name;
		const list = await this.mailboxes();
		let found = list.find((m) => m.name === upper);
		if (!found) found = list.find((m) => m.name.toLowerCase() === upper.toLowerCase());
		return found ?? null;
	}

	async createFolder(name) {
		const list = await this.mailboxes(true);
		const accountMailboxes = list.filter((m) => m.noselect);
		let parent = list.find((m) => m.jid && !m.noselect)?.accountJid;
		let leaf = name;
		for (const root of accountMailboxes) {
			if (name.startsWith(`${root.name}/`)) {
				parent = root.accountJid;
				leaf = name.slice(root.name.length + 1);
			}
		}
		if (!parent) throw new Error("sem conta para criar a pasta");
		if (leaf.includes("/")) throw new Error("o JMB Mail so aceita pastas de um nivel");
		const res = await this.jmap.one("Mailbox/set", { create: { c1: { name: leaf, parentId: parent } } });
		if (res.notCreated?.c1) throw new Error(res.notCreated.c1.description ?? res.notCreated.c1.type);
		this.invalidateMailboxes();
	}

	async deleteFolder(mbox) {
		const res = await this.jmap.one("Mailbox/set", { destroy: [mbox.jid] });
		if (res.notDestroyed?.[mbox.jid]) throw new Error(res.notDestroyed[mbox.jid].description ?? res.notDestroyed[mbox.jid].type);
		this.store.forgetMailbox(this.id, mbox.jid);
		this.invalidateMailboxes();
	}

	async renameFolder(mbox, newName) {
		const leaf = newName.split("/").pop();
		const res = await this.jmap.one("Mailbox/set", { update: { [mbox.jid]: { name: leaf } } });
		if (res.notUpdated?.[mbox.jid]) throw new Error(res.notUpdated[mbox.jid].description ?? res.notUpdated[mbox.jid].type);
		this.invalidateMailboxes();
	}

	// ------------------------------------------------------------- mensagens

	async #queryIds(jid) {
		const first = await this.jmap.one("Email/query", {
			filter: { inMailbox: jid },
			sort: [{ property: "receivedAt", isAscending: true }],
			position: 0,
			limit: 250,
			calculateTotal: true,
		});
		const ids = [...first.ids];
		const total = first.total ?? ids.length;
		const calls = [];
		for (let position = ids.length; position < total; position += 250) {
			calls.push(["Email/query", { accountId: this.id, filter: { inMailbox: jid }, sort: [{ property: "receivedAt", isAscending: true }], position, limit: 250 }, `q${position}`]);
		}
		for (let i = 0; i < calls.length; i += 30) {
			const responses = await this.jmap.call(calls.slice(i, i + 30));
			for (const [, args] of responses) ids.push(...args.ids);
		}
		return ids;
	}

	async #getProps(ids, properties) {
		const out = new Map();
		const calls = [];
		for (let i = 0; i < ids.length; i += 200) {
			calls.push(["Email/get", { accountId: this.id, ids: ids.slice(i, i + 200), properties }, `g${i}`]);
		}
		for (let i = 0; i < calls.length; i += 30) {
			const responses = await this.jmap.call(calls.slice(i, i + 30));
			for (const [, args] of responses) for (const item of args.list ?? []) out.set(item.id, item);
		}
		return out;
	}

	/** Estado atual da pasta: [{ uid, eid, jflags:Set, lflags:Set, idate }] em ordem de UID. */
	async snapshot(jid) {
		const ids = await this.#queryIds(jid);
		const props = await this.#getProps(ids, ["id", "keywords", "receivedAt"]);
		const rows = this.store.sync(this.id, jid, ids.filter((id) => props.has(id)));
		return rows.map((r) => {
			const p = props.get(r.eid);
			const kw = p?.keywords ?? {};
			const jflags = new Set();
			if (kw.$seen) jflags.add("\\Seen");
			if (kw.$flagged) jflags.add("\\Flagged");
			if (kw.$draft) jflags.add("\\Draft");
			return { uid: r.uid, eid: r.eid, jflags, lflags: new Set(r.lflags ? r.lflags.split(" ") : []), idate: Date.parse(p?.receivedAt ?? "") || 0 };
		});
	}

	/** Estado da caixa (muda quando qualquer e-mail muda) para o IDLE decidir se precisa reler. */
	async emailState() {
		const res = await this.jmap.one("Email/get", { ids: [], properties: ["id"] });
		return res.state ?? null;
	}

	/** Metadados leves (de, para, assunto, tamanho aproximado) para SEARCH. */
	async searchMeta(eids) {
		return this.#getProps(eids, ["id", "from", "to", "cc", "bcc", "subject", "receivedAt", "size"]);
	}

	/** Eids que contêm `text` (corpo e cabeçalhos) segundo o servidor. */
	async serverTextSearch(jid, field, text) {
		const filter = { inMailbox: jid, [field]: text };
		const ids = new Set();
		let position = 0;
		for (;;) {
			const res = await this.jmap.one("Email/query", { filter, position, limit: 250, calculateTotal: true });
			for (const id of res.ids) ids.add(id);
			position += res.ids.length;
			if (res.ids.length === 0 || position >= (res.total ?? 0)) break;
		}
		return ids;
	}

	// ---------------------------------------------------------- conteúdo bruto

	async raw(eid) {
		if (this.rawCache.has(eid)) {
			const buf = this.rawCache.get(eid);
			this.rawCache.delete(eid);
			this.rawCache.set(eid, buf);
			return buf;
		}
		let pending = this.inflight.get(`raw:${eid}`);
		if (!pending) {
			pending = this.jmap.download(`msg~${eid}`).finally(() => this.inflight.delete(`raw:${eid}`));
			this.inflight.set(`raw:${eid}`, pending);
		}
		const buf = await pending;
		if (!buf) return null;
		this.rawCache.set(eid, buf);
		while (this.rawCache.size > this.rawCacheMax) this.rawCache.delete(this.rawCache.keys().next().value);
		return buf;
	}

	/** { size, hdr, tree } do cache local ou baixando e analisando a mensagem. */
	async meta(eid) {
		const cached = this.store.getMeta(eid);
		if (cached) return cached;
		const raw = await this.raw(eid);
		if (!raw) return null;
		const info = analyze(raw);
		this.store.putMeta(eid, info.size, info.hdr, info.tree);
		return info;
	}

	// ----------------------------------------------------------- alterações

	/** Aplica \Seen / \Flagged no servidor. changes: [{ eid, seen?, flagged? }] */
	async setKeywords(changes) {
		const failed = new Set();
		for (let i = 0; i < changes.length; i += 100) {
			const update = {};
			for (const c of changes.slice(i, i + 100)) {
				const patch = {};
				if (c.seen !== undefined) patch["keywords/$seen"] = c.seen ? true : null;
				if (c.flagged !== undefined) patch["keywords/$flagged"] = c.flagged ? true : null;
				if (Object.keys(patch).length) update[c.eid] = patch;
			}
			if (!Object.keys(update).length) continue;
			const res = await this.jmap.one("Email/set", { update });
			for (const id of Object.keys(res.notUpdated ?? {})) failed.add(id);
		}
		return failed;
	}

	/** Move mensagens para outra pasta. Retorna { moved: Set<eid>, failed: Map<eid, motivo> }. */
	async move(eids, destJid) {
		const moved = new Set();
		const failed = new Map();
		for (let i = 0; i < eids.length; i += 100) {
			const chunk = eids.slice(i, i + 100);
			const update = Object.fromEntries(chunk.map((id) => [id, { mailboxIds: { [destJid]: true } }]));
			const res = await this.jmap.one("Email/set", { update });
			for (const id of chunk) {
				if (res.notUpdated?.[id]) failed.set(id, res.notUpdated[id].description ?? res.notUpdated[id].type);
				else moved.add(id);
			}
		}
		return { moved, failed };
	}

	/** Remove: da pasta comum vai para a Lixeira; da Lixeira apaga de vez. */
	async destroy(eids) {
		const destroyed = new Set();
		for (let i = 0; i < eids.length; i += 100) {
			const chunk = eids.slice(i, i + 100);
			const res = await this.jmap.one("Email/set", { destroy: chunk });
			for (const id of res.destroyed ?? []) destroyed.add(id);
		}
		return destroyed;
	}

	/** APPEND em Rascunhos. Retorna o id criado. */
	async importDraft(raw, mailboxJid, { seen = false, flagged = false, date = null } = {}) {
		const blob = await this.jmap.upload(raw);
		const keywords = {};
		if (seen) keywords.$seen = true;
		if (flagged) keywords.$flagged = true;
		const email = { blobId: blob.blobId, mailboxIds: { [mailboxJid]: true }, keywords };
		if (date) email.receivedAt = date;
		const res = await this.jmap.one("Email/import", { emails: { i1: email } });
		if (res.notCreated?.i1) throw new Error(res.notCreated.i1.description ?? res.notCreated.i1.type);
		return res.created.i1.id;
	}
}
