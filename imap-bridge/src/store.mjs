// Estado local da ponte (SQLite): UIDs estáveis, UIDVALIDITY, flags que o JMB Mail
// não guarda (\Answered, \Deleted, $Forwarded...) e cache do que já foi analisado.
// Nada aqui é a "fonte da verdade" das mensagens: apagar o arquivo só faz os
// clientes IMAP baixarem tudo de novo (o UIDVALIDITY muda).

import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export class Store {
	constructor(path) {
		if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
		this.db = new Database(path);
		this.db.pragma("journal_mode = WAL");
		this.db.pragma("synchronous = NORMAL");
		this.db.exec(`
			CREATE TABLE IF NOT EXISTS mbox (acct TEXT NOT NULL, jid TEXT NOT NULL, uidvalidity INTEGER NOT NULL, uidnext INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (acct, jid));
			CREATE TABLE IF NOT EXISTS msg (acct TEXT NOT NULL, jid TEXT NOT NULL, uid INTEGER NOT NULL, eid TEXT NOT NULL, lflags TEXT NOT NULL DEFAULT '', PRIMARY KEY (acct, jid, uid));
			CREATE UNIQUE INDEX IF NOT EXISTS msg_eid ON msg (acct, jid, eid);
			CREATE TABLE IF NOT EXISTS meta (eid TEXT PRIMARY KEY, size INTEGER NOT NULL, hdr BLOB NOT NULL, tree TEXT NOT NULL, used INTEGER NOT NULL);
		`);
		this.q = {
			getMbox: this.db.prepare("SELECT * FROM mbox WHERE acct = ? AND jid = ?"),
			insMbox: this.db.prepare("INSERT INTO mbox (acct, jid, uidvalidity, uidnext) VALUES (?, ?, ?, 1)"),
			setNext: this.db.prepare("UPDATE mbox SET uidnext = ? WHERE acct = ? AND jid = ?"),
			rows: this.db.prepare("SELECT uid, eid, lflags FROM msg WHERE acct = ? AND jid = ? ORDER BY uid"),
			insMsg: this.db.prepare("INSERT INTO msg (acct, jid, uid, eid) VALUES (?, ?, ?, ?)"),
			delMsg: this.db.prepare("DELETE FROM msg WHERE acct = ? AND jid = ? AND eid = ?"),
			setFlags: this.db.prepare("UPDATE msg SET lflags = ? WHERE acct = ? AND jid = ? AND eid = ?"),
			getMeta: this.db.prepare("SELECT size, hdr, tree FROM meta WHERE eid = ?"),
			putMeta: this.db.prepare("INSERT OR REPLACE INTO meta (eid, size, hdr, tree, used) VALUES (?, ?, ?, ?, ?)"),
			touchMeta: this.db.prepare("UPDATE meta SET used = ? WHERE eid = ?"),
			purgeMeta: this.db.prepare("DELETE FROM meta WHERE used < ?"),
			delMbox: this.db.prepare("DELETE FROM mbox WHERE acct = ? AND jid = ?"),
			delMsgAll: this.db.prepare("DELETE FROM msg WHERE acct = ? AND jid = ?"),
		};
	}

	/** Cria o registro da pasta se faltar. UIDVALIDITY = segundos desde 2020 (sobe sempre). */
	mailbox(acct, jid) {
		let row = this.q.getMbox.get(acct, jid);
		if (!row) {
			this.q.insMbox.run(acct, jid, Math.max(1, Math.floor(Date.now() / 1000) - 1_577_836_800));
			row = this.q.getMbox.get(acct, jid);
		}
		return row;
	}

	/**
	 * Reconcilia a pasta com a lista atual de ids do servidor (na ordem de recebimento).
	 * Ids novos ganham UIDs crescentes; ids que sumiram saem. Devolve [{ uid, eid, lflags }] por UID.
	 */
	sync(acct, jid, eids) {
		const run = this.db.transaction(() => {
			const mb = this.mailbox(acct, jid);
			const current = new Map(this.q.rows.all(acct, jid).map((r) => [r.eid, r]));
			const want = new Set(eids);
			for (const eid of current.keys()) if (!want.has(eid)) this.q.delMsg.run(acct, jid, eid);
			let next = mb.uidnext;
			for (const eid of eids) {
				if (!current.has(eid)) this.q.insMsg.run(acct, jid, next++, eid);
			}
			if (next !== mb.uidnext) this.q.setNext.run(next, acct, jid);
			return this.q.rows.all(acct, jid);
		});
		return run();
	}

	/** Reserva um UID para uma mensagem que acabou de chegar à pasta (COPY/MOVE). */
	assign(acct, jid, eid) {
		const run = this.db.transaction(() => {
			const mb = this.mailbox(acct, jid);
			const existing = this.q.rows.all(acct, jid).find((r) => r.eid === eid);
			if (existing) return existing.uid;
			this.q.insMsg.run(acct, jid, mb.uidnext, eid);
			this.q.setNext.run(mb.uidnext + 1, acct, jid);
			return mb.uidnext;
		});
		return run();
	}

	uidnext(acct, jid) {
		return this.mailbox(acct, jid).uidnext;
	}

	setLocalFlags(acct, jid, eid, flags) {
		this.q.setFlags.run([...flags].join(" "), acct, jid, eid);
	}

	forgetEmail(acct, jid, eid) {
		this.q.delMsg.run(acct, jid, eid);
	}

	forgetMailbox(acct, jid) {
		this.q.delMsgAll.run(acct, jid);
		this.q.delMbox.run(acct, jid);
	}

	getMeta(eid) {
		const row = this.q.getMeta.get(eid);
		if (!row) return null;
		this.q.touchMeta.run(Date.now(), eid);
		return { size: row.size, hdr: row.hdr, tree: JSON.parse(row.tree) };
	}

	putMeta(eid, size, hdr, tree) {
		this.q.putMeta.run(eid, size, hdr, JSON.stringify(tree), Date.now());
	}

	/** Apaga análises não usadas há mais de `days` dias. */
	purge(days = 60) {
		this.q.purgeMeta.run(Date.now() - days * 86_400_000);
	}

	close() {
		this.db.close();
	}
}
