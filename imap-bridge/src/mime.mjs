// MIME mínimo para IMAP: divide cabeçalho/corpo, monta a árvore de partes com
// deslocamentos (para BODY[1.2], BODY[HEADER]...), ENVELOPE e BODYSTRUCTURE.

const CRLF = Buffer.from("\r\n");

// ---------------------------------------------------------------------------
// Cabeçalhos
// ---------------------------------------------------------------------------

/** Fim do cabeçalho: índice do primeiro byte do corpo (depois da linha em branco). */
export function findHeaderEnd(buf, start = 0, end = buf.length) {
	for (let i = start; i < end; i++) {
		if (buf[i] === 0x0a) {
			if (i + 1 < end && buf[i + 1] === 0x0a) return i + 2; // LF LF
			if (i + 2 < end && buf[i + 1] === 0x0d && buf[i + 2] === 0x0a) return i + 3; // LF CR LF
		}
	}
	// Começa direto com a linha em branco (sem cabeçalho)
	if (end - start >= 2 && buf[start] === 0x0d && buf[start + 1] === 0x0a) return start + 2;
	if (end - start >= 1 && buf[start] === 0x0a) return start + 1;
	return end; // só cabeçalho
}

/** Campos do cabeçalho em ordem: { name, lower, raw (Buffer com a dobra original), value (desdobrado) }. */
export function parseHeaderFields(buf, start, end) {
	const fields = [];
	let i = start;
	while (i < end) {
		let lineEnd = buf.indexOf(0x0a, i);
		if (lineEnd < 0 || lineEnd >= end) lineEnd = end - 1;
		// absorve linhas de continuação (começam com espaço ou tab)
		let next = lineEnd + 1;
		while (next < end && (buf[next] === 0x20 || buf[next] === 0x09)) {
			const nl = buf.indexOf(0x0a, next);
			lineEnd = nl < 0 || nl >= end ? end - 1 : nl;
			next = lineEnd + 1;
		}
		const raw = buf.subarray(i, next);
		const text = raw.toString("latin1");
		if (text.trim() === "") break; // linha em branco = fim
		const colon = text.indexOf(":");
		if (colon > 0) {
			const name = text.slice(0, colon).trim();
			const value = text.slice(colon + 1).replace(/\r?\n[ \t]+/g, " ").replace(/\r?\n$/, "").trim();
			fields.push({ name, lower: name.toLowerCase(), raw, value });
		}
		i = next;
	}
	return fields;
}

export function headerValue(fields, name) {
	const lower = name.toLowerCase();
	return fields.find((f) => f.lower === lower)?.value ?? null;
}

/** "tipo/sub; a=b; c="d"" -> { type, subtype, params } */
export function parseContentType(value, fallback = ["text", "plain"]) {
	if (!value) return { type: fallback[0], subtype: fallback[1], params: {} };
	const parts = splitParams(value);
	const [mt = "", ...rest] = parts;
	const slash = mt.indexOf("/");
	const type = (slash > 0 ? mt.slice(0, slash) : fallback[0]).trim().toLowerCase();
	const subtype = (slash > 0 ? mt.slice(slash + 1) : fallback[1]).trim().toLowerCase() || fallback[1];
	return { type, subtype, params: paramsFrom(rest) };
}

export function parseDisposition(value) {
	if (!value) return null;
	const [first, ...rest] = splitParams(value);
	return { type: first.trim().toLowerCase(), params: paramsFrom(rest) };
}

function splitParams(value) {
	const parts = [];
	let cur = "";
	let quoted = false;
	for (let i = 0; i < value.length; i++) {
		const c = value[i];
		if (c === "\\" && quoted && i + 1 < value.length) {
			cur += value[++i];
		} else if (c === '"') {
			quoted = !quoted;
			cur += c;
		} else if (c === ";" && !quoted) {
			parts.push(cur);
			cur = "";
		} else cur += c;
	}
	parts.push(cur);
	return parts.map((p) => p.trim()).filter((p, i) => i === 0 || p !== "");
}

function paramsFrom(list) {
	const params = {};
	for (const p of list) {
		const eq = p.indexOf("=");
		if (eq <= 0) continue;
		const key = p.slice(0, eq).trim().toLowerCase();
		let val = p.slice(eq + 1).trim();
		if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) val = val.slice(1, -1);
		params[key] = val;
	}
	return params;
}

// ---------------------------------------------------------------------------
// Árvore de partes
// ---------------------------------------------------------------------------

function countLines(buf, start, end) {
	let n = 0;
	for (let i = start; i < end; i++) if (buf[i] === 0x0a) n++;
	return n;
}

/**
 * Analisa [start, end) como uma mensagem/parte.
 * Retorna { hdr:[a,b], body:[a,b], fields, type, subtype, params, id, desc, enc, size, lines, parts, msg, disposition, md5, lang, loc }
 */
export function parsePart(buf, start = 0, end = buf.length, depth = 0, defaultType = ["text", "plain"]) {
	const bodyStart = findHeaderEnd(buf, start, end);
	const fields = parseHeaderFields(buf, start, bodyStart);
	const ct = parseContentType(headerValue(fields, "content-type"), defaultType);
	const part = {
		hdr: [start, bodyStart],
		body: [bodyStart, end],
		fields,
		type: ct.type,
		subtype: ct.subtype,
		params: ct.params,
		id: headerValue(fields, "content-id"),
		desc: headerValue(fields, "content-description"),
		enc: (headerValue(fields, "content-transfer-encoding") ?? "7bit").trim().toLowerCase() || "7bit",
		size: Math.max(end - bodyStart, 0),
		lines: 0,
		parts: [],
		msg: null,
		disposition: parseDisposition(headerValue(fields, "content-disposition")),
		md5: headerValue(fields, "content-md5"),
		lang: headerValue(fields, "content-language"),
		loc: headerValue(fields, "content-location"),
	};
	if (depth > 12) return part;
	if (part.type === "multipart" && part.params.boundary) {
		part.parts = splitMultipart(buf, bodyStart, end, part.params.boundary, depth);
		if (part.subtype === "digest") {
			for (const child of part.parts) if (!headerValue(child.fields, "content-type") && child.type === "text") { child.type = "message"; child.subtype = "rfc822"; }
		}
	} else if (part.type === "message" && part.subtype === "rfc822") {
		part.msg = parsePart(buf, bodyStart, end, depth + 1);
		part.lines = countLines(buf, bodyStart, end);
	} else if (part.type === "text") {
		part.lines = countLines(buf, bodyStart, end);
	}
	return part;
}

function splitMultipart(buf, start, end, boundary, depth) {
	const delim = Buffer.from(`--${boundary}`);
	const marks = []; // { at: início da linha do delimitador, after: início da próxima linha, last }
	let i = start;
	while (i < end) {
		const atLineStart = i === start || buf[i - 1] === 0x0a;
		if (atLineStart && buf.subarray(i, i + delim.length).equals(delim)) {
			const after = i + delim.length;
			const last = buf[after] === 0x2d && buf[after + 1] === 0x2d;
			let eol = buf.indexOf(0x0a, after);
			if (eol < 0 || eol >= end) eol = end - 1;
			marks.push({ at: i, after: eol + 1, last });
			if (last) break;
			i = eol + 1;
			continue;
		}
		const nl = buf.indexOf(0x0a, i);
		if (nl < 0 || nl >= end) break;
		i = nl + 1;
	}
	const parts = [];
	for (let k = 0; k < marks.length; k++) {
		if (marks[k].last) break;
		const from = marks[k].after;
		let to = k + 1 < marks.length ? marks[k + 1].at : end;
		// o CRLF antes do delimitador pertence ao delimitador
		if (to > from && buf[to - 1] === 0x0a) to--;
		if (to > from && buf[to - 1] === 0x0d) to--;
		parts.push(parsePart(buf, from, Math.max(to, from), depth + 1));
	}
	return parts;
}

// ---------------------------------------------------------------------------
// Seções (BODY[...])
// ---------------------------------------------------------------------------

function resolvePart(root, nums) {
	let cur = root;
	for (const n of nums) {
		if (cur.parts.length) {
			cur = cur.parts[n - 1];
			if (!cur) return null;
		} else if (cur.msg) {
			const m = cur.msg;
			if (m.parts.length) {
				cur = m.parts[n - 1];
				if (!cur) return null;
			} else {
				if (n !== 1) return null;
				cur = m;
			}
		} else {
			if (n !== 1) return null;
		}
	}
	return cur;
}

/**
 * Bytes de uma seção. `spec`: "" | "HEADER" | "TEXT" | "1.2" | "1.2.MIME" | "HEADER.FIELDS (...)" | ...
 * Retorna Buffer ou null (seção inexistente).
 */
export function getSection(buf, root, spec) {
	const m = spec.trim().match(/^((?:\d+\.)*\d+)?\.?(.*)$/s);
	const nums = m[1] ? m[1].split(".").map(Number) : [];
	const rest = (m[2] ?? "").trim();
	const part = nums.length ? resolvePart(root, nums) : root;
	if (!part) return null;
	if (rest === "") {
		if (!nums.length) return buf.subarray(root.hdr[0], root.body[1]); // BODY[] inteiro
		return buf.subarray(part.body[0], part.body[1]);
	}
	const upper = rest.toUpperCase();
	if (upper === "MIME") {
		if (!nums.length) return null;
		return buf.subarray(part.hdr[0], part.hdr[1]);
	}
	// HEADER / TEXT / HEADER.FIELDS: valem para a mensagem raiz ou para message/rfc822 embutida
	const target = part.msg && nums.length ? part.msg : part;
	if (upper === "HEADER") return buf.subarray(target.hdr[0], target.hdr[1]);
	if (upper === "TEXT") return buf.subarray(target.body[0], target.body[1]);
	const fm = rest.match(/^HEADER\.FIELDS(\.NOT)?\s*\(([^)]*)\)$/i);
	if (fm) {
		const names = fm[2].split(/\s+/).filter(Boolean).map((n) => n.toLowerCase());
		const not = !!fm[1];
		const fields = target.fields ?? parseHeaderFields(buf, target.hdr[0], target.hdr[1]);
		const chosen = fields.filter((f) => names.includes(f.lower) !== not);
		return Buffer.concat([...chosen.map((f) => f.raw), CRLF]);
	}
	return null;
}

// ---------------------------------------------------------------------------
// Serialização IMAP (strings, listas)
// ---------------------------------------------------------------------------

/** String IMAP: entre aspas se for ASCII simples, senão literal. Retorna Buffer. */
export function imapString(value) {
	if (value === null || value === undefined) return Buffer.from("NIL");
	const buf = Buffer.isBuffer(value) ? value : Buffer.from(String(value), "utf8");
	let plain = buf.length < 1000;
	if (plain) for (const c of buf) if (c < 0x20 || c > 0x7e) { plain = false; break; }
	if (plain) return Buffer.from(`"${buf.toString("latin1").replace(/[\\"]/g, "\\$&")}"`);
	return Buffer.concat([Buffer.from(`{${buf.length}}\r\n`), buf]);
}

/** Texto ASCII para cabeçalhos: não-ASCII vira encoded-word (RFC 2047). */
export function encodeWord(text) {
	if (text === null || text === undefined) return null;
	if (!/[^\x20-\x7e]/.test(text)) return text;
	return `=?UTF-8?B?${Buffer.from(text, "utf8").toString("base64")}?=`;
}

function addressList(list) {
	if (!list || list.length === 0) return Buffer.from("NIL");
	const out = [Buffer.from("(")];
	for (const a of list) {
		out.push(Buffer.from("("), imapString(a.name ?? null), Buffer.from(" NIL "), imapString(a.mailbox ?? null), Buffer.from(" "), imapString(a.host ?? null), Buffer.from(")"));
	}
	out.push(Buffer.from(")"));
	return Buffer.concat(out);
}

/** Divide um cabeçalho de endereços em { name, mailbox, host } (suficiente para ENVELOPE). */
export function parseAddresses(value) {
	if (!value) return [];
	const items = [];
	let cur = "";
	let quoted = false;
	let angle = false;
	let paren = 0;
	for (let i = 0; i < value.length; i++) {
		const c = value[i];
		if (c === "\\" && (quoted || paren) && i + 1 < value.length) {
			cur += c + value[++i];
			continue;
		}
		if (c === '"' && !paren) quoted = !quoted;
		else if (!quoted && c === "(") paren++;
		else if (!quoted && c === ")" && paren) paren--;
		else if (!quoted && !paren && c === "<") angle = true;
		else if (!quoted && !paren && c === ">") angle = false;
		if (c === "," && !quoted && !angle && !paren) {
			items.push(cur);
			cur = "";
		} else cur += c;
	}
	items.push(cur);
	const out = [];
	for (const raw of items) {
		const text = raw.trim();
		if (!text) continue;
		const angleMatch = text.match(/^(.*)<([^<>]*)>\s*$/s);
		let name = null;
		let addr;
		if (angleMatch) {
			name = angleMatch[1].trim().replace(/^"(.*)"$/s, "$1").replace(/\\(.)/g, "$1").trim() || null;
			addr = angleMatch[2].trim();
		} else {
			addr = text.replace(/\(.*?\)/g, "").trim();
		}
		const at = addr.lastIndexOf("@");
		if (at < 0) {
			if (addr) out.push({ name, mailbox: addr, host: null });
			continue;
		}
		out.push({ name, mailbox: addr.slice(0, at).replace(/^.*:/, ""), host: addr.slice(at + 1) });
	}
	return out;
}

/** ENVELOPE a partir dos cabeçalhos já lidos (valores brutos, como no arquivo). */
export function envelopeFromHeaders(fields) {
	const v = (n) => headerValue(fields, n);
	const from = parseAddresses(v("from"));
	const sender = parseAddresses(v("sender"));
	const replyTo = parseAddresses(v("reply-to"));
	return buildEnvelope({
		date: v("date"),
		subject: v("subject"),
		from,
		sender: sender.length ? sender : from,
		replyTo: replyTo.length ? replyTo : from,
		to: parseAddresses(v("to")),
		cc: parseAddresses(v("cc")),
		bcc: parseAddresses(v("bcc")),
		inReplyTo: v("in-reply-to"),
		messageId: v("message-id"),
	});
}

export function buildEnvelope(e) {
	return Buffer.concat([
		Buffer.from("("),
		imapString(e.date ?? null), Buffer.from(" "),
		imapString(e.subject ?? null), Buffer.from(" "),
		addressList(e.from), Buffer.from(" "),
		addressList(e.sender), Buffer.from(" "),
		addressList(e.replyTo), Buffer.from(" "),
		addressList(e.to), Buffer.from(" "),
		addressList(e.cc), Buffer.from(" "),
		addressList(e.bcc), Buffer.from(" "),
		imapString(e.inReplyTo ?? null), Buffer.from(" "),
		imapString(e.messageId ?? null),
		Buffer.from(")"),
	]);
}

function paramList(params) {
	const entries = Object.entries(params ?? {});
	if (!entries.length) return Buffer.from("NIL");
	const out = [Buffer.from("(")];
	entries.forEach(([k, val], i) => {
		if (i) out.push(Buffer.from(" "));
		out.push(imapString(k.toUpperCase()), Buffer.from(" "), imapString(val));
	});
	out.push(Buffer.from(")"));
	return Buffer.concat(out);
}

function dispositionData(d) {
	if (!d) return Buffer.from("NIL");
	return Buffer.concat([Buffer.from("("), imapString(d.type.toUpperCase()), Buffer.from(" "), paramList(d.params), Buffer.from(")")]);
}

/** BODYSTRUCTURE (extended = true) ou BODY (false). */
export function bodyStructure(part, extended = true) {
	const sp = Buffer.from(" ");
	if (part.parts.length) {
		const out = [Buffer.from("(")];
		for (const child of part.parts) out.push(bodyStructure(child, extended));
		out.push(sp, imapString(part.subtype.toUpperCase()));
		if (extended) out.push(sp, paramList(part.params), sp, dispositionData(part.disposition), sp, imapString(part.lang), sp, imapString(part.loc));
		out.push(Buffer.from(")"));
		return Buffer.concat(out);
	}
	const out = [
		Buffer.from("("),
		imapString(part.type.toUpperCase()), sp,
		imapString(part.subtype.toUpperCase()), sp,
		paramList(part.params), sp,
		imapString(part.id), sp,
		imapString(part.desc), sp,
		imapString(part.enc.toUpperCase()), sp,
		Buffer.from(String(part.size)),
	];
	if (part.msg) {
		out.push(sp, part.msg.envelopeBuf ?? envelopeFromHeaders(part.msg.fields), sp, bodyStructure(part.msg, extended), sp, Buffer.from(String(part.lines)));
	} else if (part.type === "text") {
		out.push(sp, Buffer.from(String(part.lines)));
	}
	if (extended) out.push(sp, imapString(part.md5), sp, dispositionData(part.disposition), sp, imapString(part.lang), sp, imapString(part.loc));
	out.push(Buffer.from(")"));
	return Buffer.concat(out);
}

/** Data de recebimento no formato do IMAP: "20-Nov-2026 19:09:54 +0000". */
export function internalDate(ms) {
	const d = new Date(ms);
	const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
	const p = (n) => String(n).padStart(2, "0");
	return `${p(d.getUTCDate())}-${mon}-${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} +0000`;
}

// ---------------------------------------------------------------------------
// Nomes de pastas: UTF-7 modificado (RFC 3501 §5.1.3)
// ---------------------------------------------------------------------------

export function mutf7Encode(text) {
	let out = "";
	let buf = "";
	const flush = () => {
		if (!buf) return;
		const b = Buffer.alloc(buf.length * 2);
		for (let i = 0; i < buf.length; i++) b.writeUInt16BE(buf.charCodeAt(i), i * 2);
		out += `&${b.toString("base64").replace(/=+$/, "").replace(/\//g, ",")}-`;
		buf = "";
	};
	for (const ch of text) {
		const code = ch.codePointAt(0);
		if (code >= 0x20 && code <= 0x7e) {
			flush();
			out += ch === "&" ? "&-" : ch;
		} else buf += ch;
	}
	flush();
	return out;
}

export function mutf7Decode(text) {
	return text.replace(/&([^-]*)-/g, (_, enc) => {
		if (enc === "") return "&";
		const b = Buffer.from(enc.replace(/,/g, "/"), "base64");
		let s = "";
		for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode(b.readUInt16BE(i));
		return s;
	});
}

// ---------------------------------------------------------------------------
// Análise completa de uma mensagem (para guardar em cache)
// ---------------------------------------------------------------------------

function strip(p) {
	return {
		hdr: p.hdr, body: p.body, type: p.type, subtype: p.subtype,
		parts: p.parts.map(strip),
		msg: p.msg ? strip(p.msg) : null,
	};
}

/**
 * Tudo que o IMAP precisa saber sem rebaixar a mensagem: tamanho real, bytes do
 * cabeçalho, ENVELOPE, BODYSTRUCTURE e os deslocamentos de cada parte.
 */
export function analyze(raw) {
	const root = parsePart(raw);
	return {
		size: raw.length,
		hdr: Buffer.from(raw.subarray(0, root.hdr[1])),
		tree: {
			env: envelopeFromHeaders(root.fields).toString("base64"),
			bs: bodyStructure(root, true).toString("base64"),
			bb: bodyStructure(root, false).toString("base64"),
			part: strip(root),
		},
	};
}
