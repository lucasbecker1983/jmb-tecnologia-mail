import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ImapFlow } from "imapflow";
import { createFakeJmap, rawMessage, USER, PASS } from "./fake-jmap.mjs";
import { startServer, loadConfig } from "../src/server.mjs";

let fake;
let server;
let dir;
let port;

before(async () => {
	dir = mkdtempSync(join(tmpdir(), "imapbridge-"));
	execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(dir, "k.pem"), "-out", join(dir, "c.pem"), "-subj", "/CN=localhost", "-days", "1"], { stdio: "ignore" });
	fake = createFakeJmap();
	const base = await fake.listen();
	const inbox = "mbx1~inbox";
	fake.add(inbox, rawMessage({ id: "a", subject: "Primeira", body: "ola mundo" }), { seen: true });
	fake.add(inbox, rawMessage({ id: "b", subject: "Segunda", from: "Maria <maria@ex.com>", body: "reuniao amanha" }));
	fake.add(inbox, rawMessage({ id: "c", subject: "Terceira com acento: ação", body: "texto final" }), { flagged: true });
	const config = { ...loadConfig({ JMAP_BASE: base, IMAP_DATA_DIR: dir, IMAP_TLS_CERT: join(dir, "c.pem"), IMAP_TLS_KEY: join(dir, "k.pem"), IMAPS_PORT: "0", IMAP_PORT: "0", IMAP_IDLE_POLL_MS: "300" }), portTls: 0, portPlain: 0, smtpPortTls: 0, smtpPortPlain: 0 };
	server = startServer(config, () => {});
	// porta 0 deixa o SO escolher; startServer so liga se porta truthy, entao liga manualmente
	server.close();
	port = 19930 + Math.floor(Math.random() * 500);
	server = startServer({ ...config, portTls: port, portPlain: 0, bind: "127.0.0.1" }, () => {});
	await new Promise((r) => setTimeout(r, 200));
});

after(async () => {
	server?.close();
	await fake?.close();
	rmSync(dir, { recursive: true, force: true });
});

const client = (pass = PASS, user = USER) =>
	new ImapFlow({ host: "127.0.0.1", port, secure: true, auth: { user, pass }, tls: { rejectUnauthorized: false }, logger: false, disableAutoIdle: true });

test("senha errada e recusada", async () => {
	const c = client("errada");
	await assert.rejects(c.connect(), (e) => /AUTHENTICATIONFAILED|Usuario|invalid|Command failed/i.test(String(e.responseText ?? e.message)));
});

test("lista pastas com uso especial", async () => {
	const c = client();
	await c.connect();
	const list = await c.list();
	const byName = Object.fromEntries(list.map((m) => [m.path, m]));
	assert.ok(byName.INBOX && byName.Sent && byName.Drafts && byName.Archive && byName.Spam && byName.Trash && byName.Clientes);
	assert.equal(byName.Sent.specialUse, "\\Sent");
	assert.equal(byName.Spam.specialUse, "\\Junk");
	assert.equal(byName.Trash.specialUse, "\\Trash");
	await c.logout();
});

test("seleciona, busca metadados e baixa mensagens", async () => {
	const c = client();
	await c.connect();
	const lock = await c.getMailboxLock("INBOX");
	try {
		assert.equal(c.mailbox.exists, 3);
		assert.ok(c.mailbox.uidValidity > 0n);
		const msgs = [];
		for await (const m of c.fetch("1:*", { uid: true, flags: true, envelope: true, size: true, bodyStructure: true, internalDate: true })) msgs.push(m);
		assert.equal(msgs.length, 3);
		assert.deepEqual(msgs.map((m) => m.uid), [1, 2, 3]);
		assert.equal(msgs[0].envelope.subject, "Primeira");
		assert.ok(msgs[0].flags.has("\\Seen"));
		assert.ok(!msgs[1].flags.has("\\Seen"));
		assert.ok(msgs[2].flags.has("\\Flagged"));
		assert.equal(msgs[1].envelope.from[0].address, "maria@ex.com");
		assert.equal(msgs[0].bodyStructure.type, "text/plain");
		assert.equal(msgs[0].size, Buffer.byteLength(rawMessage({ id: "a", subject: "Primeira", body: "ola mundo" })));
		const dl = await c.download("2");
		const text = await new Promise((resolve) => {
			const chunks = [];
			dl.content.on("data", (d) => chunks.push(d));
			dl.content.on("end", () => resolve(Buffer.concat(chunks).toString()));
		});
		assert.match(text, /reuniao amanha/);
		const head = await c.fetchOne("1", { headers: ["subject", "from"] });
		assert.match(head.headers.toString(), /Subject: Primeira/);
	} finally {
		lock.release();
	}
	await c.logout();
});

test("marcar lida e estrela vai ao servidor; flags locais persistem", async () => {
	const c = client();
	await c.connect();
	const lock = await c.getMailboxLock("INBOX");
	try {
		await c.messageFlagsAdd("2", ["\\Seen", "\\Flagged", "\\Answered"]);
		const serverMsg = [...fake.emails.values()].find((e) => e.raw.toString().includes("Message-ID: <b@"));
		assert.equal(serverMsg.keywords.$seen, true);
		assert.equal(serverMsg.keywords.$flagged, true);
		assert.equal(serverMsg.keywords.$answered, undefined);
		await c.messageFlagsRemove("2", ["\\Flagged"]);
		assert.equal(serverMsg.keywords.$flagged, undefined);
	} finally {
		lock.release();
	}
	await c.logout();
	const c2 = client();
	await c2.connect();
	const lock2 = await c2.getMailboxLock("INBOX");
	try {
		const m = await c2.fetchOne("2", { flags: true });
		assert.ok(m.flags.has("\\Answered"), "\\Answered ficou guardado na ponte");
		assert.ok(m.flags.has("\\Seen"));
	} finally {
		lock2.release();
	}
	await c2.logout();
});

test("busca por flag, remetente, assunto e corpo", async () => {
	const c = client();
	await c.connect();
	const lock = await c.getMailboxLock("INBOX");
	try {
		assert.deepEqual(await c.search({ flagged: true }, { uid: true }), [3]);
		assert.deepEqual(await c.search({ from: "maria" }, { uid: true }), [2]);
		assert.deepEqual(await c.search({ subject: "terceira" }, { uid: true }), [3]);
		assert.deepEqual(await c.search({ body: "ola mundo" }, { uid: true }), [1]);
		assert.deepEqual(await c.search({ seen: false }, { uid: true }), [3]);
		assert.deepEqual(await c.search({ or: [{ from: "maria" }, { flagged: true }] }, { uid: true }), [2, 3]);
		assert.deepEqual(await c.search({ not: { seen: true } }, { uid: true }), [3]);
	} finally {
		lock.release();
	}
	await c.logout();
});

test("UIDs continuam os mesmos entre conexoes e mensagem nova ganha UID maior", async () => {
	const c = client();
	await c.connect();
	let lock = await c.getMailboxLock("INBOX");
	const validity = c.mailbox.uidValidity;
	lock.release();
	await c.logout();
	fake.add("mbx1~inbox", rawMessage({ id: "d", subject: "Quarta", body: "nova" }));
	const c2 = client();
	await c2.connect();
	lock = await c2.getMailboxLock("INBOX");
	try {
		assert.equal(c2.mailbox.uidValidity, validity);
		const uids = [];
		for await (const m of c2.fetch("1:*", { uid: true })) uids.push(m.uid);
		assert.deepEqual(uids, [1, 2, 3, 4]);
	} finally {
		lock.release();
	}
	await c2.logout();
});

test("mover para a lixeira e para uma pasta, com COPYUID", async () => {
	const c = client();
	await c.connect();
	const lock = await c.getMailboxLock("INBOX");
	try {
		const res = await c.messageMove("4", "Trash", { uid: true });
		assert.ok(res.uidMap);
		assert.equal(res.uidMap.get(4), 1);
		const inTrash = [...fake.emails.values()].filter((e) => e.mailboxId === "mbx1~trash");
		assert.equal(inTrash.length, 1);
		assert.equal(c.mailbox.exists, 3);
		await c.messageMove("1", "Clientes", { uid: true });
		assert.equal([...fake.emails.values()].filter((e) => e.mailboxId === "mbx1~f~1").length, 1);
	} finally {
		lock.release();
	}
	await c.logout();
});

test("\\Deleted + EXPUNGE manda para a lixeira; na lixeira apaga de vez", async () => {
	const c = client();
	await c.connect();
	let lock = await c.getMailboxLock("INBOX");
	try {
		await c.messageDelete("2", { uid: true });
		assert.equal([...fake.emails.values()].filter((e) => e.mailboxId === "mbx1~trash").length, 2);
		assert.equal(c.mailbox.exists, 1);
	} finally {
		lock.release();
	}
	lock = await c.getMailboxLock("Trash");
	try {
		const before = fake.emails.size;
		await c.messageDelete("1:*", { uid: true });
		assert.equal(fake.emails.size, before - 2);
	} finally {
		lock.release();
	}
	await c.logout();
});

test("APPEND: rascunho entra, outras pastas recusam com mensagem clara", async () => {
	const c = client();
	await c.connect();
	await c.append("Drafts", rawMessage({ id: "rasc", subject: "Rascunho", body: "x" }), ["\\Seen"]);
	assert.ok([...fake.emails.values()].some((e) => e.mailboxId === "mbx1~drafts" && e.raw.toString().includes("Rascunho")));
	await assert.rejects(c.append("INBOX", rawMessage({ id: "z", subject: "Nao" })), (e) => /rascunhos/i.test(String(e.responseText ?? e.message)));
	await c.logout();
});

test("criar, renomear e apagar pasta", async () => {
	const c = client();
	await c.connect();
	await c.mailboxCreate("Projetos");
	assert.ok((await c.list()).some((m) => m.path === "Projetos"));
	await c.mailboxRename("Projetos", "Projetos2");
	assert.ok((await c.list()).some((m) => m.path === "Projetos2"));
	await c.mailboxDelete("Projetos2");
	assert.ok(!(await c.list()).some((m) => m.path === "Projetos2"));
	await assert.rejects(c.mailboxDelete("Trash"));
	await c.logout();
});

test("IDLE avisa de mensagem nova", async () => {
	const c = client();
	await c.connect();
	const lock = await c.getMailboxLock("INBOX");
	try {
		const got = new Promise((resolve) => c.once("exists", (e) => resolve(e.count)));
		const idle = c.idle();
		setTimeout(() => fake.add("mbx1~inbox", rawMessage({ id: "e", subject: "Chegou", body: "agora" })), 150);
		const count = await Promise.race([got, new Promise((_, rej) => setTimeout(() => rej(new Error("IDLE nao avisou")), 5000))]);
		assert.ok(count >= 2);
		await c.noop();
		await idle;
	} finally {
		lock.release();
	}
	await c.logout();
});

test("status de pasta e pasta inexistente", async () => {
	const c = client();
	await c.connect();
	const st = await c.status("INBOX", { messages: true, unseen: true, uidNext: true, uidValidity: true });
	assert.ok(st.messages >= 1 && st.uidNext > st.messages);
	await assert.rejects(c.getMailboxLock("NaoExiste"));
	await c.logout();
});

test("bloqueia depois de muitas senhas erradas", async () => {
	server.limiter.maxFails = 3;
	for (let i = 0; i < 3; i++) {
		const c = client("x", `alvo${i}@x.com`);
		await assert.rejects(c.connect());
	}
	const c = client(PASS, USER);
	await assert.rejects(c.connect(), (e) => /Muitas tentativas/i.test(String(e.responseText ?? e.message)));
	server.limiter.fails.clear();
});
