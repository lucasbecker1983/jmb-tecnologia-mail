"use client";

import Link from "next/link";
import { useState } from "react";
import { APP_VERSION } from "@/lib/app-version";
import { Download } from "@/components/icons";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { promptPwaInstall, usePwaInstall } from "./pwa-install-utils";
import { useSidebar } from "./sidebar-state";
import { useShortcuts } from "./shortcuts";
import { Keyboard } from "@/components/icons";
import { useLanguage } from "./language-provider";

export function SidebarFooter() {
	const { t } = useLanguage();
	const { minimal } = useSidebar();
	const { openHelpModal, shortcutsEnabled, shortcutsPreferenceLoading } = useShortcuts();
	if (minimal) return null;

  return (
    <div className="px-3 pt-3 flex flex-col gap-2">
      <InstallAppButton />
      {shortcutsEnabled && !shortcutsPreferenceLoading && (
        <button
          type="button"
          onClick={openHelpModal}
          className="max-md:hidden flex items-center justify-between w-full px-2.5 py-1.5 text-xs text-neutral-500 hover:text-neutral-800 hover:bg-neutral-200/60 rounded-lg transition-colors"
        >
          <span className="flex items-center gap-1.5">
            <Keyboard className="w-3.5 h-3.5 text-neutral-400" />
            {t("navigation.shortcuts")}
          </span>
          <kbd className="px-1.5 py-0.5 font-mono text-[10px] bg-white border border-neutral-200 rounded text-neutral-500 shadow-2xs">
            ?
          </kbd>
        </button>
      )}
      <PoweredBy />
    </div>
  );
}

/**
 * Product credit, shared by the mail and Drive sidebars. It leads to the About page,
 * which carries the AGPLv3 source offer; keep this path to it.
 */
export function PoweredBy({ className = "px-1" }: { className?: string }) {
	return (
      <p className={`${className} text-[11px] text-neutral-500`}>
        <Link href="/settings/about" className="hover:underline text-neutral-500">
          JMB Tecnologia Mail v{APP_VERSION}
        </Link>
      </p>
	);
}

/**
 * Phone only: installs the webmail as an app. Android/Chrome opens the browser's own install
 * prompt; on iPhone there is none, so the button explains the Safari Share menu instead.
 * Hidden once installed, and on desktop (the browser's address bar offers install there).
 */
function InstallAppButton() {
	const { t } = useLanguage();
	const state = usePwaInstall();
	const [iosHelpOpen, setIosHelpOpen] = useState(false);
	if (state === "none") return null;
	return (
		<>
			<button
				type="button"
				onClick={() => (state === "prompt" ? void promptPwaInstall() : setIosHelpOpen(true))}
				className="flex min-h-11 w-full items-center gap-3 rounded-xl bg-neutral-100 px-3 text-sm font-medium text-neutral-800 hover:bg-neutral-200 md:hidden"
			>
				<Download className="h-5 w-5 shrink-0" />
				{t("pwa.install")}
			</button>
			<Dialog open={iosHelpOpen} onOpenChange={setIosHelpOpen}>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>{t("pwa.iosTitle")}</DialogTitle>
						<DialogDescription>{t("pwa.iosDescription")}</DialogDescription>
					</DialogHeader>
					<ol className="list-decimal space-y-2 pl-5 text-sm text-neutral-800">
						<li>{t("pwa.iosStep1")}</li>
						<li>{t("pwa.iosStep2")}</li>
						<li>{t("pwa.iosStep3")}</li>
					</ol>
				</DialogContent>
			</Dialog>
		</>
	);
}
