"use client";

import { useEffect, useState } from "react";
import { BellRing, X } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { browserSupportsPush, enablePushNotifications, hasActivePushSubscription } from "@/lib/push/client";
import { isIos, isStandalone } from "./pwa-install-utils";

const DISMISS_KEY = "jmb-push-dispensado";
const DISMISS_DAYS = 14;

function wasDismissedRecently(): boolean {
	try {
		const at = Number(window.localStorage.getItem(DISMISS_KEY));
		return at > 0 && Date.now() - at < DISMISS_DAYS * 24 * 60 * 60 * 1000;
	} catch {
		return false;
	}
}

/**
 * Cartão "Avisar quando chegar e-mail" no celular. No iPhone o aviso só existe com o app instalado
 * e a permissão só pode ser pedida depois de um toque, por isso é um botão e não um pedido automático.
 */
export function PushOptInBanner() {
	const { t } = useLanguage();
	const [visible, setVisible] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let cancelled = false;
		(async () => {
			if (!browserSupportsPush() || wasDismissedRecently()) return;
			if (isIos() && !isStandalone()) return;
			if (!window.matchMedia("(max-width: 767px)").matches && !isStandalone()) return;
			if (Notification.permission === "denied") return;
			if (Notification.permission === "granted" && (await hasActivePushSubscription().catch(() => true))) return;
			if (!cancelled) setVisible(true);
		})();
		return () => { cancelled = true; };
	}, []);

	if (!visible) return null;

	function dismiss() {
		try {
			window.localStorage.setItem(DISMISS_KEY, String(Date.now()));
		} catch {
			// Sem armazenamento (modo privado): esconde só nesta visita.
		}
		setVisible(false);
	}

	async function enable() {
		setBusy(true);
		setError(null);
		try {
			await enablePushNotifications();
			setVisible(false);
		} catch (cause) {
			const detail = cause instanceof Error ? cause.message : String(cause);
			setError(Notification.permission === "denied" ? t("pushOptIn.denied") : `${t("pushOptIn.failed")} (${detail})`);
		} finally {
			setBusy(false);
		}
	}

	return (
		<div className="mx-3 mb-3 rounded-2xl bg-white p-3 shadow-sm ring-1 ring-neutral-200 md:hidden" role="region" aria-label={t("pushOptIn.title")}>
			<div className="flex items-center gap-3">
				<span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--night)] text-white">
					<BellRing className="h-5 w-5" />
				</span>
				<div className="min-w-0 flex-1">
					<p className="text-sm font-semibold text-neutral-900">{t("pushOptIn.title")}</p>
					<p className="text-xs text-neutral-600">{t("pushOptIn.text")}</p>
				</div>
				<button
					type="button"
					onClick={() => void enable()}
					disabled={busy}
					className="min-h-10 shrink-0 rounded-full bg-blue-600 px-4 text-sm font-semibold text-white active:bg-blue-700 disabled:opacity-60"
				>
					{t("pushOptIn.action")}
				</button>
				<button
					type="button"
					onClick={dismiss}
					aria-label={t("pwa.bannerDismiss")}
					className="-mr-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-neutral-500 active:bg-neutral-100"
				>
					<X className="h-5 w-5" />
				</button>
			</div>
			{error && <p role="alert" className="mt-2 text-xs text-red-700">{error}</p>}
		</div>
	);
}
