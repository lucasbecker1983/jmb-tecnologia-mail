// Analisador de comandos IMAP (RFC 3501) com literais (inclusive LITERAL+).
//
// parseCommand(buf, pos, acked) lê UM comando a partir de `pos`.
//   { status: "ok", cmd: { tag, name, args }, end }  comando completo
//   { status: "need", ack }                           faltam bytes (ack = posição do literal que pede "+")
//   { status: "error", message, end, tag }            comando malformado (descartar até `end`)
//
// Tokens: { t: "a", v } átomo | { t: "s", v|raw } string/literal | { t: "l", v: [...] } lista.

export const MAX_LINE = 64 * 1024;
export const MAX_LITERAL = 25 * 1024 * 1024;

class NeedMore extends Error {
	constructor(ack = null) {
		super("need more");
		this.ack = ack;
	}
}
class Bad extends Error {}

const SP = 0x20;
const CR = 0x0d;
const LF = 0x0a;
const DQUOTE = 0x22;
const LPAREN = 0x28;
const RPAREN = 0x29;
const LBRACE = 0x7b;
const BACKSLASH = 0x5c;

function isAtomEnd(c) {
	return c === SP || c === CR || c === LF || c === LPAREN || c === RPAREN || c === DQUOTE || c === undefined;
}

class Cursor {
	constructor(buf, i, acked) {
		this.buf = buf;
		this.i = i;
		this.acked = acked;
		this.limit = Math.min(buf.length, i + MAX_LINE + MAX_LITERAL);
	}
	peek() {
		if (this.i >= this.buf.length) throw new NeedMore();
		return this.buf[this.i];
	}
}

function readQuoted(s) {
	s.i++; // aspas de abertura
	const out = [];
	for (;;) {
		const c = s.peek();
		if (c === BACKSLASH) {
			s.i++;
			out.push(s.peek());
			s.i++;
		} else if (c === DQUOTE) {
			s.i++;
			break;
		} else if (c === CR || c === LF) {
			throw new Bad("aspas sem fechar");
		} else {
			out.push(c);
			s.i++;
		}
		if (out.length > MAX_LINE) throw new Bad("string longa demais");
	}
	return { t: "s", v: Buffer.from(out).toString("utf8") };
}

function readLiteral(s) {
	const start = s.i;
	s.i++; // {
	let digits = "";
	while (s.peek() >= 0x30 && s.peek() <= 0x39) {
		digits += String.fromCharCode(s.peek());
		s.i++;
	}
	let plus = false;
	if (s.peek() === 0x2b) {
		plus = true;
		s.i++;
	}
	if (s.peek() !== 0x7d || digits === "") throw new Bad("literal invalido");
	s.i++;
	if (s.peek() === CR) s.i++;
	if (s.peek() !== LF) throw new Bad("literal invalido");
	s.i++;
	const n = Number(digits);
	if (n > MAX_LITERAL) throw new Bad("literal grande demais");
	if (s.i + n > s.buf.length) throw new NeedMore(plus || s.acked?.has(start) ? null : start);
	const raw = s.buf.subarray(s.i, s.i + n);
	s.i += n;
	return { t: "s", raw };
}

function readAtom(s) {
	const start = s.i;
	let depth = 0;
	for (;;) {
		if (s.i >= s.buf.length) throw new NeedMore();
		const c = s.buf[s.i];
		if (c === 0x5b) {
			// [ ... ] dentro de um átomo (BODY[HEADER.FIELDS (A B)]) pode ter espaço e parênteses
			depth++;
			s.i++;
			continue;
		}
		if (depth > 0) {
			if (c === 0x5d) depth--;
			else if (c === CR || c === LF) throw new Bad("colchete sem fechar");
			s.i++;
			continue;
		}
		if (isAtomEnd(c)) break;
		s.i++;
		if (s.i - start > MAX_LINE) throw new Bad("atomo longo demais");
	}
	if (s.i === start) throw new Bad("argumento esperado");
	return { t: "a", v: s.buf.subarray(start, s.i).toString("utf8") };
}

function readList(s) {
	s.i++; // (
	const items = [];
	for (;;) {
		let c = s.peek();
		while (c === SP) {
			s.i++;
			c = s.peek();
		}
		if (c === RPAREN) {
			s.i++;
			return { t: "l", v: items };
		}
		items.push(readToken(s));
		if (items.length > 100000) throw new Bad("lista longa demais");
	}
}

function readToken(s) {
	const c = s.peek();
	if (c === DQUOTE) return readQuoted(s);
	if (c === LPAREN) return readList(s);
	if (c === LBRACE) return readLiteral(s);
	return readAtom(s);
}

export function parseCommand(buf, pos = 0, acked = null) {
	// Linhas em branco entre comandos são ignoradas.
	while (pos < buf.length && (buf[pos] === CR || buf[pos] === LF)) pos++;
	if (pos >= buf.length) return { status: "need", ack: null };
	const s = new Cursor(buf, pos, acked);
	try {
		const tag = readAtom(s).v;
		if (s.peek() !== SP) {
			// "tag" sozinho ou lixo
			throw new Bad("comando esperado");
		}
		s.i++;
		let name = readAtom(s).v.toUpperCase();
		const args = [];
		if (name === "UID") {
			if (s.peek() !== SP) throw new Bad("UID precisa de subcomando");
			s.i++;
			name = `UID ${readAtom(s).v.toUpperCase()}`;
		}
		for (;;) {
			const c = s.peek();
			if (c === CR || c === LF) break;
			if (c !== SP) throw new Bad("espaco esperado");
			s.i++;
			const next = s.peek();
			if (next === CR || next === LF) break; // espaço sobrando antes do fim da linha
			args.push(readToken(s));
		}
		if (s.buf[s.i] === CR) s.i++;
		if (s.i >= s.buf.length) throw new NeedMore();
		if (s.buf[s.i] !== LF) throw new Bad("fim de linha invalido");
		s.i++;
		return { status: "ok", cmd: { tag, name, args }, end: s.i };
	} catch (error) {
		if (error instanceof NeedMore) {
			if (buf.length - pos > MAX_LINE + MAX_LITERAL) return { status: "error", message: "comando grande demais", end: buf.length, tag: "*" };
			return { status: "need", ack: error.ack };
		}
		if (error instanceof Bad) {
			let end = buf.indexOf(LF, pos);
			end = end < 0 ? buf.length : end + 1;
			const tag = buf.subarray(pos, Math.min(end, pos + 64)).toString("utf8").split(/[ \r\n]/)[0] || "*";
			return { status: "error", message: error.message, end, tag };
		}
		throw error;
	}
}

/** Texto de um token string/átomo. */
export function str(token) {
	if (!token) return "";
	if (token.t === "l") return "";
	if (token.v !== undefined) return token.v;
	return token.raw.toString("utf8");
}

export function isNil(token) {
	return token?.t === "a" && token.v.toUpperCase() === "NIL";
}

/** Conjunto de sequência ("1:5,8,10:*") -> lista de [de, ate]; null se inválido. `*` vira o maior valor. */
export function parseSequenceSet(text, max) {
	const ranges = [];
	for (const part of text.split(",")) {
		if (!part) return null;
		const m = part.match(/^(\*|\d+)(?::(\*|\d+))?$/);
		if (!m) return null;
		const a = m[1] === "*" ? max : Number(m[1]);
		const b = m[2] === undefined ? a : m[2] === "*" ? max : Number(m[2]);
		if (a < 1 || b < 1) return null;
		ranges.push([Math.min(a, b), Math.max(a, b)]);
	}
	return ranges;
}

export function inRanges(ranges, n) {
	for (const [a, b] of ranges) if (n >= a && n <= b) return true;
	return false;
}
