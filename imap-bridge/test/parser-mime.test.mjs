import test from "node:test";
import assert from "node:assert/strict";
import { parseCommand, parseSequenceSet, inRanges, str } from "../src/parser.mjs";
import { parsePart, getSection, bodyStructure, envelopeFromHeaders, mutf7Encode, mutf7Decode, parseAddresses, internalDate } from "../src/mime.mjs";

const buf = (s) => Buffer.from(s, "utf8");

test("comando simples e UID", () => {
	const r = parseCommand(buf("a1 LOGIN user@x.com \"se nha\"\r\n"));
	assert.equal(r.status, "ok");
	assert.equal(r.cmd.tag, "a1");
	assert.equal(r.cmd.name, "LOGIN");
	assert.deepEqual(r.cmd.args.map(str), ["user@x.com", "se nha"]);
	const u = parseCommand(buf("a2 uid fetch 1:* (FLAGS UID BODY.PEEK[HEADER.FIELDS (From Subject)]<0.100>)\r\n"));
	assert.equal(u.cmd.name, "UID FETCH");
	assert.equal(str(u.cmd.args[0]), "1:*");
	assert.equal(u.cmd.args[1].t, "l");
	assert.equal(str(u.cmd.args[1].v[2]), "BODY.PEEK[HEADER.FIELDS (From Subject)]<0.100>");
});

test("literais: sincronos pedem + e LITERAL+ nao", () => {
	const part = buf("a3 APPEND INBOX (\\Seen) {5}\r\nhel");
	const need = parseCommand(part);
	assert.equal(need.status, "need");
	assert.ok(need.ack !== null);
	const need2 = parseCommand(buf("a3 APPEND INBOX {5+}\r\nhel"));
	assert.equal(need2.status, "need");
	assert.equal(need2.ack, null);
	const full = parseCommand(buf("a3 APPEND INBOX {5+}\r\nhello\r\n"));
	assert.equal(full.status, "ok");
	assert.equal(full.cmd.args[1].raw.toString(), "hello");
	// literal binario com CRLF dentro
	const bin = parseCommand(buf("a4 APPEND INBOX {6}\r\nab\r\ncd\r\n"));
	assert.equal(bin.status, "ok");
	assert.equal(bin.cmd.args[1].raw.toString(), "ab\r\ncd");
});

test("comando incompleto e malformado", () => {
	assert.equal(parseCommand(buf("a5 NOOP")).status, "need");
	assert.equal(parseCommand(buf("a6\r\n")).status, "error");
	const bad = parseCommand(buf("a7 SELECT \"abc\r\n"));
	assert.equal(bad.status, "error");
	assert.equal(bad.tag, "a7");
});

test("conjuntos de sequencia", () => {
	const r = parseSequenceSet("1:3,7,10:*", 20);
	assert.ok(inRanges(r, 2) && inRanges(r, 7) && inRanges(r, 15) && !inRanges(r, 5));
	assert.equal(parseSequenceSet("1:x", 5), null);
});

const SAMPLE = [
	"From: =?UTF-8?B?Sm9zw6k=?= <jose@exemplo.com>",
	"To: A <a@x.com>, \"Silva, B\" <b@x.com>",
	"Subject: Ola",
	"Message-ID: <m1@x>",
	"MIME-Version: 1.0",
	'Content-Type: multipart/mixed; boundary="XX"',
	"",
	"preambulo",
	"--XX",
	"Content-Type: multipart/alternative; boundary=\"YY\"",
	"",
	"--YY",
	"Content-Type: text/plain; charset=utf-8",
	"",
	"texto",
	"--YY",
	"Content-Type: text/html; charset=utf-8",
	"",
	"<b>html</b>",
	"--YY--",
	"--XX",
	"Content-Type: application/pdf; name=\"a.pdf\"",
	"Content-Disposition: attachment; filename=\"a.pdf\"",
	"Content-Transfer-Encoding: base64",
	"",
	"QUJD",
	"--XX--",
	"",
].join("\r\n");

test("arvore MIME e secoes", () => {
	const b = buf(SAMPLE);
	const root = parsePart(b);
	assert.equal(root.type, "multipart");
	assert.equal(root.parts.length, 2);
	assert.equal(root.parts[0].parts.length, 2);
	assert.equal(getSection(b, root, "1.1").toString(), "texto");
	assert.equal(getSection(b, root, "1.2").toString(), "<b>html</b>");
	assert.equal(getSection(b, root, "2").toString(), "QUJD");
	assert.match(getSection(b, root, "2.MIME").toString(), /Content-Disposition: attachment/);
	assert.match(getSection(b, root, "HEADER").toString(), /^From:/);
	assert.ok(getSection(b, root, "HEADER").toString().endsWith("\r\n\r\n"));
	assert.equal(getSection(b, root, "").length, b.length);
	const fields = getSection(b, root, "HEADER.FIELDS (Subject message-id)").toString();
	assert.equal(fields, "Subject: Ola\r\nMessage-ID: <m1@x>\r\n\r\n");
	assert.ok(!getSection(b, root, "HEADER.FIELDS.NOT (Subject)").toString().includes("Subject"));
	assert.equal(getSection(b, root, "9"), null);
});

test("BODYSTRUCTURE e ENVELOPE", () => {
	const b = buf(SAMPLE);
	const root = parsePart(b);
	const bs = bodyStructure(root).toString();
	assert.match(bs, /^\(\(\("TEXT" "PLAIN" \("CHARSET" "utf-8"\) NIL NIL "7BIT" 5 0/);
	assert.match(bs, /"ALTERNATIVE"/);
	assert.match(bs, /"APPLICATION" "PDF" \("NAME" "a.pdf"\) NIL NIL "BASE64" 4 NIL \("ATTACHMENT" \("FILENAME" "a.pdf"\)\)/);
	assert.match(bs, /"MIXED" \("BOUNDARY" "XX"\)/);
	const env = envelopeFromHeaders(root.fields).toString();
	assert.match(env, /"Ola"/);
	assert.match(env, /"b" "x.com"/);
	assert.match(env, /"Silva, B"/);
	assert.match(env, /"<m1@x>"\)$/);
});

test("mensagem encaminhada (message/rfc822)", () => {
	const inner = "From: x@y.com\r\nSubject: dentro\r\n\r\ncorpo interno\r\n";
	const raw = `From: a@b.com\r\nContent-Type: message/rfc822\r\n\r\n${inner}`;
	const b = buf(raw);
	const root = parsePart(b);
	assert.ok(root.msg);
	assert.equal(getSection(b, root, "1.TEXT").toString(), "corpo interno\r\n");
	assert.match(getSection(b, root, "1.HEADER").toString(), /dentro/);
	assert.match(bodyStructure(root).toString(), /"MESSAGE" "RFC822"/);
});

test("enderecos, data e UTF-7 modificado", () => {
	assert.deepEqual(parseAddresses('"Silva, B" <b@x.com>, c@y.org'), [
		{ name: "Silva, B", mailbox: "b", host: "x.com" },
		{ name: null, mailbox: "c", host: "y.org" },
	]);
	assert.equal(internalDate(Date.UTC(2026, 10, 20, 19, 9, 54)), "20-Nov-2026 19:09:54 +0000");
	assert.equal(mutf7Encode("Caixa de saída"), "Caixa de sa&AO0-da");
	assert.equal(mutf7Decode("Caixa de sa&AO0-da"), "Caixa de saída");
	assert.equal(mutf7Decode(mutf7Encode("A&B 日本")), "A&B 日本");
});
