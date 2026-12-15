"use client";

import { useSyncExternalStore } from "react";

/**
 * Instalação do webmail como aplicativo (PWA).
 *
 * O Chrome/Android avisa uma única vez, logo no carregamento, que o app pode ser instalado
 * (`beforeinstallprompt`); por isso o evento é guardado aqui, quando o módulo carrega, e não
 * quando o botão aparece. No iPhone não existe esse evento: lá a instalação é sempre pelo
 * menu Compartilhar do Safari, e o botão só mostra como fazer.
 */
type InstallPromptEvent = Event & {
	prompt: () => Promise<void>;
	userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

let deferredPrompt: InstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

if (typeof window !== "undefined") {
	window.addEventListener("beforeinstallprompt", (event) => {
		event.preventDefault();
		deferredPrompt = event as InstallPromptEvent;
		notify();
	});
	window.addEventListener("appinstalled", () => {
		deferredPrompt = null;
		installed = true;
		notify();
	});
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** Já aberto como aplicativo instalado (tela cheia, sem a barra do navegador). */
export function isStandalone(): boolean {
	if (typeof window === "undefined") return false;
	return window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** iPhone ou iPad (o iPadOS se apresenta como Mac, mas tem toque). */
export function isIos(): boolean {
	if (typeof navigator === "undefined") return false;
	return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export type PwaInstallState = "prompt" | "ios" | "android" | "none";

function snapshot(): PwaInstallState {
	if (installed || isStandalone()) return "none";
	if (deferredPrompt) return "prompt";
	if (isIos()) return "ios";
	// Android whose browser has not offered (yet): the banner explains the menu path instead.
	if (/android/i.test(navigator.userAgent)) return "android";
	return "none";
}

/** Como o app pode ser instalado neste aparelho agora: pelo aviso do navegador, pelo Safari, ou não pode. */
export function usePwaInstall(): PwaInstallState {
	return useSyncExternalStore(subscribe, snapshot, () => "none");
}

/** Abre o aviso de instalação do navegador. Devolve true se a pessoa aceitou. */
export async function promptPwaInstall(): Promise<boolean> {
	const event = deferredPrompt;
	if (!event) return false;
	deferredPrompt = null;
	notify();
	await event.prompt();
	const choice = await event.userChoice;
	return choice.outcome === "accepted";
}

/**
 * Celular com a opção "Versão para computador" do navegador ligada: a página é desenhada
 * numa largura de monitor (~980 px) e encolhida na tela, e o navegador só cria um atalho
 * em vez de instalar. Sinal usado: tela de toque e página bem mais larga que a tela física
 * na orientação atual. Se o navegador mentir também a largura da tela, o aviso só não aparece.
 */
function desktopModeSnapshot(): boolean {
	if (typeof window === "undefined") return false;
	if (navigator.maxTouchPoints < 1 || !window.matchMedia("(pointer: coarse)").matches) return false;
	const landscape = window.matchMedia("(orientation: landscape)").matches;
	const screenWidth = landscape ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height);
	return screenWidth < 600 && window.innerWidth > screenWidth * 1.5;
}

function subscribeResize(listener: () => void) {
	window.addEventListener("resize", listener);
	return () => window.removeEventListener("resize", listener);
}

export function useDesktopModeOnPhone(): boolean {
	return useSyncExternalStore(subscribeResize, desktopModeSnapshot, () => false);
}
