"use client";

import { useState, useSyncExternalStore } from "react";
import { Download, Smartphone, X } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PushOptInBanner } from "./push-opt-in-banner";
import { promptPwaInstall, useDesktopModeOnPhone, usePwaInstall } from "./pwa-install-utils";

const DISMISS_KEY = "jmb-pwa-install-dispensado";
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
 * Manual install steps, shared by the banner and the side menu: Safari's on iPhone (it has no
 * install prompt), Chrome's menu on Android when the browser has not offered the prompt.
 */
export function IosInstallDialog({ open, onOpenChange, android = false }: { open: boolean; onOpenChange: (open: boolean) => void; android?: boolean }) {
	const { t } = useLanguage();
	const k = android ? "pwa.android" : "pwa.ios";
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>{t(`${k}Title`)}</DialogTitle>
					<DialogDescription>{t(`${k}Description`)}</DialogDescription>
				</DialogHeader>
				<ol className="list-decimal space-y-2 pl-5 text-sm text-neutral-800">
					<li>{t(`${k}Step1`)}</li>
					<li>{t(`${k}Step2`)}</li>
					<li>{t(`${k}Step3`)}</li>
				</ol>
			</DialogContent>
		</Dialog>
	);
}

/**
 * Top of the mail pages on a phone.
 * - Phone in the browser's "desktop site" mode: says how to turn it off (the page is drawn at
 *   monitor width and the browser only makes a shortcut), with oversized text because the
 *   whole page is shrunk to fit.
 * - App not installed: offers to install it. Nothing shows once installed (the browser stops
 *   offering it and the app runs full screen), and "Agora não" hides it for 14 days.
 */
export function PwaInstallBanner() {
	const { t } = useLanguage();
	const state = usePwaInstall();
	const desktopMode = useDesktopModeOnPhone();
	const [dismissed, setDismissed] = useState(() => typeof window !== "undefined" && wasDismissedRecently());
	const [iosHelpOpen, setIosHelpOpen] = useState(false);

	if (desktopMode) {
		return (
			<div role="alert" className="mx-4 mb-4 flex items-start gap-5 rounded-3xl bg-amber-50 p-7 text-amber-950 ring-1 ring-amber-200">
				<Smartphone className="mt-1 h-14 w-14 shrink-0" />
				<div className="min-w-0">
					<p className="text-4xl font-semibold leading-tight">{t("pwa.desktopModeTitle")}</p>
					<p className="mt-3 text-3xl leading-snug">{t("pwa.desktopModeText")}</p>
				</div>
			</div>
		);
	}

	// Com o app instalado (ou o convite dispensado), o lugar fica para o pedido de notificação.
	if (state === "none" || dismissed) return <PushOptInBanner />;

	function dismiss() {
		try {
			window.localStorage.setItem(DISMISS_KEY, String(Date.now()));
		} catch {
			// Private mode without storage: hide it for this visit only.
		}
		setDismissed(true);
	}

	return (
		<>
			<div className="mx-3 mb-3 flex items-center gap-3 rounded-2xl bg-white p-3 shadow-sm ring-1 ring-neutral-200 md:hidden">
				<span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--night)] text-white">
					<Download className="h-5 w-5" />
				</span>
				<div className="min-w-0 flex-1">
					<p className="text-sm font-semibold text-neutral-900">{t("pwa.bannerTitle")}</p>
					<p className="text-xs text-neutral-600">{t("pwa.bannerText")}</p>
				</div>
				<button
					type="button"
					onClick={() => (state === "prompt" ? void promptPwaInstall() : setIosHelpOpen(true))}
					className="min-h-10 shrink-0 rounded-full bg-blue-600 px-4 text-sm font-semibold text-white active:bg-blue-700"
				>
					{t("pwa.bannerAction")}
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
			<IosInstallDialog open={iosHelpOpen} onOpenChange={setIosHelpOpen} android={state === "android"} />
		</>
	);
}

const noopSubscribe = () => () => {};

/** How this window was opened, in plain technical words, for support ("standalone · WebAPK · SW"). */
function appModeSnapshot(): string {
	const modes = ["fullscreen", "standalone", "minimal-ui", "browser"];
	const mode = modes.find((name) => window.matchMedia(`(display-mode: ${name})`).matches) ?? "?";
	const parts = [mode];
	if (document.referrer.startsWith("android-app://org.chromium.webapk")) parts.push("WebAPK");
	else if (document.referrer.startsWith("android-app://")) parts.push(document.referrer.replace("android-app://", "").split("/")[0]);
	if ((navigator as Navigator & { standalone?: boolean }).standalone) parts.push("iOS");
	parts.push(navigator.serviceWorker?.controller ? "SW" : "sem SW");
	parts.push(`${window.innerWidth}/${screen.width}px`);
	return parts.join(" · ");
}

/** About page line: lets support see from a phone print whether it runs as an installed app. */
export function AppModeValue() {
	const value = useSyncExternalStore(noopSubscribe, appModeSnapshot, () => "");
	return <dd className="font-mono text-xs text-neutral-900">{value}</dd>;
}
