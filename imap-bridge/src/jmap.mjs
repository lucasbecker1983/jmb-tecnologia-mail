// Cliente JMAP mínimo (RFC 8620/8621) para falar com o JMB Tecnologia Mail.
// A autenticação é HTTP Basic com o e-mail e a senha de aplicativo do usuário.

const USING = ["urn:ietf:params:jmap:core", "urn:ietf:params:jmap:mail", "urn:ietf:params:jmap:submission"];

export class JmapAuthError extends Error {}
export class JmapError extends Error {
	constructor(message, status = 0) {
		super(message);
		this.status = status;
	}
}

export class Jmap {
	/** @param {string} base ex.: https://webmail.jmbtecnologia.com.br  */
	constructor(base, user, password, fetchImpl = fetch) {
		this.base = base.replace(/\/+$/, "");
		this.auth = `Basic ${Buffer.from(`${user}:${password}`, "utf8").toString("base64")}`;
		this.user = user;
		this.fetch = fetchImpl;
		this.session = null;
	}

	async #request(url, init = {}, retries = 2) {
		let lastError;
		for (let attempt = 0; attempt <= retries; attempt++) {
			try {
				const res = await this.fetch(url, {
					...init,
					headers: { Authorization: this.auth, "User-Agent": "jmb-mail-imap-bridge", ...(init.headers ?? {}) },
					signal: AbortSignal.timeout(init.timeoutMs ?? 60_000),
				});
				if (res.status === 401 || res.status === 403) {
					await res.arrayBuffer().catch(() => {});
					throw new JmapAuthError(`HTTP ${res.status}`);
				}
				if (res.status >= 500 || res.status === 429) {
					await res.arrayBuffer().catch(() => {});
					lastError = new JmapError(`HTTP ${res.status}`, res.status);
					await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
					continue;
				}
				return res;
			} catch (error) {
				if (error instanceof JmapAuthError) throw error;
				lastError = error instanceof JmapError ? error : new JmapError(error?.message ?? String(error));
				await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
			}
		}
		throw lastError ?? new JmapError("falha de rede");
	}

	/** Valida as credenciais e guarda a sessão. Lança JmapAuthError se forem inválidas. */
	async connect() {
		const res = await this.#request(`${this.base}/jmap/session`, {}, 1);
		if (!res.ok) throw new JmapError(`sessao JMAP: HTTP ${res.status}`, res.status);
		const session = await res.json();
		const accountId = session.primaryAccounts?.["urn:ietf:params:jmap:mail"] ?? Object.keys(session.accounts ?? {})[0];
		if (!accountId) throw new JmapError("sessao JMAP sem conta");
		// O JMB Mail autentica só pela senha de aplicativo (o usuário digitado é um rótulo);
		// o dono real da senha vem na sessão.
		this.owner = session.username || this.user;
		this.session = session;
		this.accountId = accountId;
		return session;
	}

	/** Executa chamadas de método. Retorna a lista de respostas [[nome, args, id], ...]. */
	async call(methodCalls) {
		const res = await this.#request(this.session.apiUrl, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ using: USING, methodCalls }),
		});
		if (!res.ok) throw new JmapError(`JMAP ${res.status}: ${(await res.text()).slice(0, 200)}`, res.status);
		const body = await res.json();
		const out = body.methodResponses ?? [];
		for (const [name, args] of out) if (name === "error") throw new JmapError(`${args?.type ?? "erro"}: ${args?.description ?? ""}`);
		return out;
	}

	/** Uma chamada só; devolve os argumentos da resposta. */
	async one(name, args) {
		const [response] = await this.call([[name, { accountId: this.accountId, ...args }, "c0"]]);
		return response[1];
	}

	blobUrl(blobId, name = "mensagem.eml", type = "message/rfc822") {
		return this.session.downloadUrl
			.replace("{accountId}", encodeURIComponent(this.accountId))
			.replace("{blobId}", encodeURIComponent(blobId))
			.replace("{name}", encodeURIComponent(name))
			.replace("{type}", encodeURIComponent(type));
	}

	async download(blobId) {
		const res = await this.#request(this.blobUrl(blobId));
		if (res.status === 404) return null;
		if (!res.ok) throw new JmapError(`download: HTTP ${res.status}`, res.status);
		return Buffer.from(await res.arrayBuffer());
	}

	async upload(buffer, type = "message/rfc822") {
		const url = this.session.uploadUrl.replace("{accountId}", encodeURIComponent(this.accountId));
		const res = await this.#request(url, { method: "POST", headers: { "Content-Type": type }, body: buffer });
		if (!res.ok) throw new JmapError(`upload: HTTP ${res.status}`, res.status);
		return res.json();
	}
}
