import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import nodemailer from "nodemailer";
import { createFakeJmap, USER, PASS } from "./fake-jmap.mjs";
import { startServer, loadConfig } from "../src/server.mjs";
import { unstuff, HourlyQuota } from "../src/smtp.mjs";

let fake, server, dir, port, port587;

before(async () => {
	dir = mkdtempSync(join(tmpdir(), "smtpbridge-"));
	execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(dir, "k.pem"), "-out", join(dir, "c.pem"), "-subj", "/CN=localhost", "-days", "1"], { stdio: "ignore" });
	fake = createFakeJmap();
	const base = await fake.listen();
	const config = loadConfig({ JMAP_BASE: base, IMAP_DATA_DIR: dir, IMAP_TLS_CERT: join(dir, "c.pem"), IMAP_TLS_KEY: join(dir, "k.pem") });
	port = 20100 + Math.floor(Math.random() * 400);
	port587 = port + 500;
	server = startServer({ ...config, portTls: 0, portPlain: 0, smtpPortTls: port, smtpPortPlain: port587, bind: "127.0.0.1" }, () => {});
	await new Promise((r) => setTimeout(r, 200));
});
after(async () => {
	server?.close();
	await fake?.close();
	rmSync(dir, { recursive: true, force: true });
});

const transport = (opts = {}) =>
	nodemailer.createTransport({ host: "127.0.0.1", port, secure: true, auth: { user: USER, pass: PASS }, tls: { rejectUnauthorized: false }, ...opts });

test("remove o ponto extra das linhas", () => {
	assert.equal(unstuff(Buffer.from("..oi\r\n..\r\nfim\r\n")).toString(), ".oi\r\n.\r\nfim\r\n");
});

test("limite por hora", () => {
	const q = new HourlyQuota(2);
	assert.ok(q.take("a") && q.take("a"));
	assert.ok(!q.take("a"));
	assert.ok(q.take("b"));
});

test("envia pela 465: chega como envio no JMB Mail", async () => {
	const t = transport();
	const info = await t.sendMail({ from: "Ana <ana@x.com>", to: "cliente@ex.com", subject: "Orcamento", text: "segue o orcamento\n.ponto no comeco\nfim" });
	assert.match(info.response, /^250/);
	assert.equal(fake.sent.length, 1);
	const sent = fake.sent[0];
	assert.equal(sent.identityId, "mbx1~ana@x.com");
	assert.match(sent.raw, /Subject: Orcamento/);
	assert.match(sent.raw, /\r\n\.ponto no comeco\r\n/);
	assert.equal([...fake.emails.values()].filter((e) => e.mailboxId === "mbx1~drafts").length, 0, "nenhum rascunho sobra");
});

test("usa o endereco certo quando ha varias identidades", async () => {
	const t = transport();
	await t.sendMail({ from: "vendas@x.com", to: "a@ex.com", subject: "Vendas", text: "x" });
	assert.equal(fake.sent.at(-1).identityId, "mbx1~vendas@x.com");
});

test("Cco so no envelope vira cabecalho Bcc", async () => {
	const t = transport();
	await t.sendMail({ from: "ana@x.com", to: "a@ex.com", subject: "Cco", text: "x", envelope: { from: "ana@x.com", to: ["a@ex.com", "oculto@ex.com"] } });
	assert.match(fake.sent.at(-1).raw, /^Bcc: oculto@ex\.com\r\n/);
});

test("anexo e acentos passam inteiros", async () => {
	const t = transport();
	await t.sendMail({ from: "ana@x.com", to: "a@ex.com", subject: "Relatório ação", text: "olá", attachments: [{ filename: "a.txt", content: "conteudo do anexo" }] });
	const raw = fake.sent.at(-1).raw;
	assert.match(raw, /filename="?a\.txt/);
	assert.match(raw, /Y29udGV1ZG8gZG8gYW5leG8=|conteudo do anexo/);
});

test("recusa remetente que nao e da conta", async () => {
	const t = transport();
	await assert.rejects(t.sendMail({ from: "estranho@outro.com", to: "a@ex.com", subject: "x", text: "x" }), (e) => /553|Remetente nao autorizado/.test(String(e.response ?? e.message)));
});

test("senha errada e recusada; sem TLS nao deixa entrar", async () => {
	await assert.rejects(transport({ auth: { user: USER, pass: "errada" } }).sendMail({ from: "ana@x.com", to: "a@ex.com", subject: "x", text: "x" }), (e) => /535|invalidos/.test(String(e.response ?? e.message)));
	const plain = nodemailer.createTransport({ host: "127.0.0.1", port: port587, secure: false, ignoreTLS: true, auth: { user: USER, pass: PASS } });
	await assert.rejects(plain.sendMail({ from: "ana@x.com", to: "a@ex.com", subject: "x", text: "x" }), (e) => /530|STARTTLS|auth/i.test(String(e.response ?? e.message)));
});

test("587 com STARTTLS funciona", async () => {
	const t = nodemailer.createTransport({ host: "127.0.0.1", port: port587, secure: false, requireTLS: true, auth: { user: USER, pass: PASS }, tls: { rejectUnauthorized: false } });
	const before = fake.sent.length;
	await t.sendMail({ from: "ana@x.com", to: "a@ex.com", subject: "Por 587", text: "ok" });
	assert.equal(fake.sent.length, before + 1);
});

test("falha do envio no servidor vira erro e nao deixa rascunho", async () => {
	fake.failSend = true;
	const t = transport();
	await assert.rejects(t.sendMail({ from: "ana@x.com", to: "a@ex.com", subject: "Falha", text: "x" }), (e) => /550|Limite do Resend/.test(String(e.response ?? e.message)));
	fake.failSend = false;
	const drafts = [...fake.emails.values()].filter((e) => e.mailboxId === "mbx1~drafts" && e.raw.toString().includes("Subject: Falha"));
	assert.equal(drafts.length, 0);
});
