// JMAP de mentira (em memória) com o mesmo formato do JMB Mail, para testar a ponte IMAP.
import http from "node:http";

export const USER = "ana@x.com";
export const PASS = "app-secreta";

export function rawMessage({ from = "Joao <joao@ex.com>", to = "ana@x.com", subject = "Oi", body = "corpo", id = "m1", extra = [] }) {
	return [`From: ${from}`, `To: ${to}`, `Subject: ${subject}`, `Message-ID: <${id}@ex.com>`, "MIME-Version: 1.0", ...extra, "Content-Type: text/plain; charset=utf-8", "", body, ""].join("\r\n");
}

export function createFakeJmap() {
	const state = { n: 0, mailboxes: [], emails: new Map(), uploads: new Map(), version: 1, calls: [], sent: [] };
	const root = "mbx1";
	const mk = (id, name, parentId, role, order) => ({ id, name, parentId, role, sortOrder: order, totalEmails: 0, unreadEmails: 0, myRights: { mayAddItems: true, mayRemoveItems: true, maySetSeen: true } });
	state.mailboxes = [
		mk(root, USER, null, null, 0),
		mk(`${root}~inbox`, "Inbox", root, "inbox", 1),
		mk(`${root}~drafts`, "Drafts", root, "drafts", 2),
		mk(`${root}~sent`, "Sent", root, "sent", 3),
		mk(`${root}~archive`, "Archive", root, "archive", 4),
		mk(`${root}~junk`, "Spam", root, "junk", 5),
		mk(`${root}~trash`, "Trash", root, "trash", 6),
		mk(`${root}~f~1`, "Clientes", root, null, 10),
	];
	state.add = (mailboxId, raw, { seen = false, flagged = false, at = null } = {}) => {
		const id = `msg_${++state.n}`;
		state.emails.set(id, { id, mailboxId, raw: Buffer.from(raw), keywords: { ...(seen ? { $seen: true } : {}), ...(flagged ? { $flagged: true } : {}) }, receivedAt: at ?? new Date(Date.UTC(2026, 10, 1, 12, 0, state.n)).toISOString() });
		state.version++;
		return id;
	};
	const inMailbox = (e, id) => e.mailboxId === id;
	const asAddr = (raw, header) => {
		const m = raw.toString().match(new RegExp(`^${header}: (.*)$`, "mi"));
		if (!m) return null;
		return m[1].split(",").map((s) => {
			const a = s.match(/^(.*)<(.*)>/);
			return a ? { name: a[1].trim() || null, email: a[2] } : { name: null, email: s.trim() };
		});
	};
	const objectFor = (e, props) => {
		const text = e.raw.toString();
		const subject = text.match(/^Subject: (.*)$/mi)?.[1] ?? "";
		const full = { id: e.id, keywords: e.keywords, receivedAt: e.receivedAt, size: e.raw.length, from: asAddr(e.raw, "From"), to: asAddr(e.raw, "To"), cc: asAddr(e.raw, "Cc"), bcc: null, subject };
		return props ? Object.fromEntries(["id", ...props].filter((p) => p in full).map((p) => [p, full[p]])) : full;
	};
	const methods = {
		"Mailbox/get": () => {
			const list = state.mailboxes.map((m) => ({ ...m, totalEmails: [...state.emails.values()].filter((e) => inMailbox(e, m.id)).length, unreadEmails: [...state.emails.values()].filter((e) => inMailbox(e, m.id) && !e.keywords.$seen).length }));
			return { list, state: String(state.version) };
		},
		"Mailbox/set": (a) => {
			const created = {};
			const notCreated = {};
			for (const [cid, v] of Object.entries(a.create ?? {})) {
				if (v.name.includes("/")) { notCreated[cid] = { type: "invalidProperties" }; continue; }
				const id = `${root}~f~${100 + state.mailboxes.length}`;
				state.mailboxes.push(mk(id, v.name, v.parentId, null, 20));
				created[cid] = { id };
			}
			const notDestroyed = {};
			for (const id of a.destroy ?? []) {
				const i = state.mailboxes.findIndex((m) => m.id === id);
				if (i >= 0 && !state.mailboxes[i].role) state.mailboxes.splice(i, 1);
				else notDestroyed[id] = { type: "forbidden" };
			}
			const notUpdated = {};
			for (const [id, patch] of Object.entries(a.update ?? {})) {
				const m = state.mailboxes.find((x) => x.id === id);
				if (m && !m.role) m.name = patch.name;
				else notUpdated[id] = { type: "forbidden" };
			}
			return { created, notCreated, notDestroyed, notUpdated };
		},
		"Email/query": (a) => {
			let list = [...state.emails.values()];
			const f = a.filter ?? {};
			if (f.inMailbox) list = list.filter((e) => inMailbox(e, f.inMailbox));
			if (f.text) list = list.filter((e) => e.raw.toString().toLowerCase().includes(f.text.toLowerCase()));
			if (f.body) list = list.filter((e) => e.raw.toString().split("\r\n\r\n").slice(1).join("").toLowerCase().includes(f.body.toLowerCase()));
			list.sort((x, y) => x.receivedAt.localeCompare(y.receivedAt) || x.id.localeCompare(y.id));
			const position = a.position ?? 0;
			const limit = Math.min(a.limit ?? 250, 250);
			return { ids: list.slice(position, position + limit).map((e) => e.id), total: list.length, position };
		},
		"Email/get": (a) => {
			const list = [];
			for (const id of a.ids ?? []) {
				const e = state.emails.get(id);
				if (e) list.push(objectFor(e, a.properties));
			}
			return { list, notFound: [], state: String(state.version) };
		},
		"Email/set": (a) => {
			const updated = {};
			const notUpdated = {};
			for (const [id, patch] of Object.entries(a.update ?? {})) {
				const e = state.emails.get(id);
				if (!e) { notUpdated[id] = { type: "notFound" }; continue; }
				for (const [k, v] of Object.entries(patch)) {
					if (k.startsWith("keywords/")) {
						const kw = k.slice(9);
						if (v) e.keywords[kw] = true;
						else delete e.keywords[kw];
					} else if (k === "mailboxIds") {
						const dest = Object.keys(v)[0];
						if (dest.endsWith("~sent") && e.mailboxId !== dest) { notUpdated[id] = { type: "invalidProperties", description: "Received mail cannot be moved to Sent" }; continue; }
						e.mailboxId = dest;
					}
				}
				updated[id] = null;
			}
			const destroyed = [];
			for (const id of a.destroy ?? []) {
				const e = state.emails.get(id);
				if (!e) continue;
				if (e.mailboxId === `${root}~trash`) state.emails.delete(id);
				else e.mailboxId = `${root}~trash`;
				destroyed.push(id);
			}
			state.version++;
			return { updated, notUpdated, destroyed };
		},
		"Identity/get": () => ({ list: [{ id: `${root}~ana@x.com`, email: "ana@x.com", name: "Ana" }, { id: `${root}~vendas@x.com`, email: "vendas@x.com", name: "Vendas" }] }),
		"EmailSubmission/set": (a, created) => {
			const out = {};
			const notCreated = {};
			for (const [cid, v] of Object.entries(a.create ?? {})) {
				const eid = created[String(v.emailId).replace(/^#/, "")] ?? v.emailId;
				const e = state.emails.get(eid);
				if (state.failSend) { notCreated[cid] = { type: "forbidden", description: "Limite do Resend" }; continue; }
				if (!e) { notCreated[cid] = { type: "invalidProperties" }; continue; }
				state.sent.push({ identityId: v.identityId, raw: e.raw.toString() });
				state.emails.delete(eid);
				out[cid] = { id: `sent_${state.sent.length}` };
			}
			return { created: out, notCreated };
		},
		"Email/import": (a) => {
			const created = {};
			const notCreated = {};
			for (const [cid, v] of Object.entries(a.emails)) {
				const up = state.uploads.get(v.blobId);
				const dest = Object.keys(v.mailboxIds)[0];
				if (!up || !dest.endsWith("~drafts")) { notCreated[cid] = { type: "invalidProperties", description: "so rascunhos" }; continue; }
				created[cid] = { id: state.add(dest, up, { seen: !!v.keywords?.$seen }) };
			}
			return { created, notCreated };
		},
	};
	const server = http.createServer(async (req, res) => {
		state.calls.push(`${req.method} ${req.url.split("?")[0]}`);
		const auth = req.headers.authorization ?? "";
		if (auth !== `Basic ${Buffer.from(`${USER}:${PASS}`).toString("base64")}`) {
			res.writeHead(401, { "WWW-Authenticate": "Basic" }).end("{}");
			return;
		}
		const base = `http://127.0.0.1:${server.address().port}`;
		const chunks = [];
		for await (const c of req) chunks.push(c);
		const body = Buffer.concat(chunks);
		if (req.url === "/jmap/session") {
			res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
				username: USER,
				primaryAccounts: { "urn:ietf:params:jmap:mail": "usr1" },
				accounts: { usr1: {} },
				apiUrl: `${base}/jmap/api`,
				downloadUrl: `${base}/jmap/download/{accountId}/{blobId}/{name}?type={type}`,
				uploadUrl: `${base}/jmap/upload/{accountId}`,
			}));
			return;
		}
		if (req.url === "/jmap/api" && req.method === "POST") {
			const { methodCalls } = JSON.parse(body.toString());
			const createdIds = {};
			const out = methodCalls.map(([name, args, id]) => {
				state.calls.push(name);
				const fn = methods[name];
				if (!fn) return ["error", { type: "unknownMethod" }, id];
				const result = fn(args, createdIds);
				if (name === "Email/import") for (const [cid, c] of Object.entries(result.created ?? {})) createdIds[cid] = c.id;
				return [name, { accountId: "usr1", ...result }, id];
			});
			res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ methodResponses: out }));
			return;
		}
		const dl = req.url.match(/^\/jmap\/download\/[^/]+\/([^/]+)\//);
		if (dl) {
			const id = decodeURIComponent(dl[1]).replace(/^msg~/, "");
			const e = state.emails.get(id);
			if (!e) return res.writeHead(404).end();
			res.writeHead(200, { "Content-Type": "message/rfc822", "Content-Length": e.raw.length }).end(e.raw);
			return;
		}
		if (req.url.startsWith("/jmap/upload/") && req.method === "POST") {
			const blobId = `up~${++state.n}`;
			state.uploads.set(blobId, body);
			res.writeHead(201, { "Content-Type": "application/json" }).end(JSON.stringify({ accountId: "usr1", blobId, type: "message/rfc822", size: body.length }));
			return;
		}
		res.writeHead(404).end("{}");
	});
	state.listen = () => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`)));
	state.close = () => new Promise((resolve) => server.close(resolve));
	return state;
}
