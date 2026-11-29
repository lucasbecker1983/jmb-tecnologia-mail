import test from "node:test";
import assert from "node:assert/strict";
import { certbotArgs, groupByWebroot, managedNames, parseDotenv, parseSan, parseWebrootMap, renderServerName } from "../deploy/sync-dominios.mjs";

test("dotenv aceita export, aspas e comentarios", () => {
	const env = parseDotenv('# x\nexport A=1\nB="dois"\nC = \'tres\'\n\nbad line\n');
	assert.deepEqual(env, { A: "1", B: "dois", C: "tres" });
});

test("nomes do certificado e mapa de pastas", () => {
	assert.deepEqual(parseSan("X509v3 Subject Alternative Name:\n    DNS:imap.a.com, DNS:A.com"), ["imap.a.com", "a.com"]);
	const conf = "[renewalparams]\nkey_type = ecdsa\n[[webroot_map]]\nimap.a.com = /var/www/html\na.com = /srv/site\n";
	assert.deepEqual(parseWebrootMap(conf), { "imap.a.com": "/var/www/html", "a.com": "/srv/site" });
});

test("nomes gerenciados e agrupamento por pasta", () => {
	assert.deepEqual(managedNames(["B.com"], ["imap", "smtp"]), ["imap.b.com", "smtp.b.com"]);
	const groups = groupByWebroot(["a.com", "imap.a.com", "imap.b.com"], { "a.com": "/srv/site", "imap.a.com": "/var/www/html" }, "/var/www/html");
	assert.deepEqual(groups, [["/srv/site", ["a.com"]], ["/var/www/html", ["imap.a.com", "imap.b.com"]]]);
});

test("argumentos do certbot e vhost", () => {
	const args = certbotArgs("imap.a.com", [["/var/www/html", ["imap.a.com", "smtp.a.com"]], ["/srv/site", ["a.com"]]]);
	assert.deepEqual(args.slice(args.indexOf("--webroot") + 1), ["-w", "/var/www/html", "-d", "imap.a.com", "-d", "smtp.a.com", "-w", "/srv/site", "-d", "a.com"]);
	assert.ok(args.includes("--expand") && args.includes("--non-interactive"));
	assert.equal(args.filter((a) => a === "-d").length, 3);
	assert.equal(renderServerName("server {\n  server_name old.a.com;\n}", ["x.a.com", "y.a.com"]), "server {\n  server_name x.a.com y.a.com;\n}");
	assert.throws(() => renderServerName("server {}", ["x"]));
});
