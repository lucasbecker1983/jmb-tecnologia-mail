"use client";

import Link from "next/link";
import { APP_VERSION } from "@/lib/app-version";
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
      {shortcutsEnabled && !shortcutsPreferenceLoading && (
        <button
          type="button"
          onClick={openHelpModal}
          className="flex items-center justify-between w-full px-2.5 py-1.5 text-xs text-neutral-500 hover:text-neutral-800 hover:bg-neutral-200/60 rounded-lg transition-colors"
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
