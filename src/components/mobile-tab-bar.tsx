"use client";

import clsx from "clsx";
import Link from "next/link";
import { usePathname } from "next/navigation";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { CalendarDays, FolderPlus, HardDrive, Mail, MailPlus, Menu, Plus, UploadCloud } from "@/components/icons";
import { DRIVE_NEW_FOLDER_EVENT, DRIVE_UPLOAD_EVENT } from "@/app/(drive)/drive-events";
import { useCompose } from "@/components/compose/compose-context";
import { getFolderNavCount } from "@/components/dashboard-nav-utils";
import { useLanguage } from "@/components/language-provider";
import { useSelectedMailbox } from "@/components/mailbox-provider";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useMessageCounts } from "@/hooks/use-message-counts";
import { useSidebar } from "./sidebar-state";

/**
 * Barra fixa no rodapé do celular (e do aplicativo instalado): E-mail, Agenda, Escrever no
 * centro, Arquivos e Menu. Substitui no celular o botão flutuante Escrever, o ícone de menu
 * e a grade de apps do topo. Some enquanto a barra de resposta de uma mensagem aberta está
 * na tela (body[data-reply-bar], em globals.css). Fica no fluxo da página, não por cima.
 */
/** Disparado pelo botão central na Agenda; a página da agenda abre um evento novo. */
export const CALENDAR_NEW_EVENT = "jmb:calendar-new-event";

export function MobileTabBar() {
	const { t } = useLanguage();
	const pathname = usePathname();
	const user = useCurrentUser();
	const { openComposer } = useCompose();
	const { toggle, mobileOpen } = useSidebar();
	const { selectedMailbox, isLoading } = useSelectedMailbox();
	const { counts } = useMessageCounts(selectedMailbox?.id, !isLoading);
	const unread = getFolderNavCount("inbox", counts.folders);

	const inCalendar = pathname.startsWith("/calendar");
	const inDrive = pathname.startsWith("/drive");
	const tabs = [
		{ href: "/inbox", label: t("tabBar.mail"), icon: Mail, active: !inCalendar && !inDrive && !mobileOpen, badge: unread, show: true },
		{ href: "/calendar", label: t("tabBar.calendar"), icon: CalendarDays, active: inCalendar && !mobileOpen, show: user?.calendarEnabled !== false },
		{ href: "/drive", label: t("tabBar.files"), icon: HardDrive, active: inDrive && !mobileOpen, show: user?.driveEnabled !== false },
	].filter((tab) => tab.show);
	const [first, ...rest] = tabs;
	const left = tabs.length >= 2 ? tabs.slice(0, 2) : [first];
	const right = tabs.length >= 2 ? tabs.slice(2) : rest;

	return (
		<nav aria-label={t("tabBar.label")} className="mobile-tab-bar relative z-30 shrink-0 border-t border-neutral-200 bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
			<div className="grid h-16 grid-cols-5 items-stretch px-1">
				{left.map((tab) => <TabLink key={tab.href} {...tab} />)}
				{left.length < 2 && <span aria-hidden="true" />}
				<div className="flex items-start justify-center">
					{/* O botão central cria o que a tela mostra: e-mail, evento ou arquivo. */}
					{inDrive ? (
						<DropdownMenu.Root>
							<DropdownMenu.Trigger asChild>
								<button type="button" aria-label={t("drive.new")} className={centerClass}>
									<Plus className="h-6 w-6" />
								</button>
							</DropdownMenu.Trigger>
							<DropdownMenu.Portal>
								<DropdownMenu.Content side="top" align="center" sideOffset={10} className="z-[200] min-w-52 rounded-2xl border border-neutral-200 bg-white p-1.5 shadow-xl">
									<DropdownMenu.Item className={menuItemClass} onSelect={() => window.dispatchEvent(new Event(DRIVE_UPLOAD_EVENT))}><UploadCloud className="h-5 w-5" />{t("drive.fileUpload")}</DropdownMenu.Item>
									<DropdownMenu.Item className={menuItemClass} onSelect={() => window.dispatchEvent(new Event(DRIVE_NEW_FOLDER_EVENT))}><FolderPlus className="h-5 w-5" />{t("drive.newFolder")}</DropdownMenu.Item>
								</DropdownMenu.Content>
							</DropdownMenu.Portal>
						</DropdownMenu.Root>
					) : inCalendar ? (
						<button type="button" onClick={() => window.dispatchEvent(new Event(CALENDAR_NEW_EVENT))} aria-label={t("calendar.newEvent")} className={centerClass}>
							<Plus className="h-6 w-6" />
						</button>
					) : (
						<button type="button" onClick={() => openComposer()} aria-label={t("navigation.compose")} className={centerClass}>
							<MailPlus className="h-6 w-6" />
						</button>
					)}
				</div>
				{right.map((tab) => <TabLink key={tab.href} {...tab} />)}
				{right.length < 1 && <span aria-hidden="true" />}
				<button
					type="button"
					onClick={toggle}
					aria-expanded={mobileOpen}
					className={clsx("tab-item flex flex-col items-center justify-center gap-1 text-xs font-medium", mobileOpen ? "text-blue-700" : "text-neutral-600")}
				>
					<span className={clsx("flex h-8 w-14 items-center justify-center rounded-full motion-safe:transition-colors", mobileOpen && "bg-blue-100")}>
						<Menu className="h-5 w-5" />
					</span>
					{t("tabBar.menu")}
				</button>
			</div>
		</nav>
	);
}

const centerClass = "tab-compose -mt-5 flex h-14 w-14 items-center justify-center rounded-2xl shadow-lg ring-4 ring-[var(--color-page)] active:scale-95 motion-safe:transition-transform";
const menuItemClass = "flex min-h-12 cursor-pointer items-center gap-3 rounded-xl px-3 text-sm font-medium text-neutral-800 outline-none data-[highlighted]:bg-neutral-100";

function TabLink({ href, label, icon: Icon, active, badge }: { href: string; label: string; icon: typeof Mail; active: boolean; badge?: number }) {
	return (
		<Link
			href={href}
			aria-current={active ? "page" : undefined}
			className={clsx("tab-item flex flex-col items-center justify-center gap-1 text-xs font-medium", active ? "text-blue-700" : "text-neutral-600")}
		>
			<span className={clsx("relative flex h-8 w-14 items-center justify-center rounded-full motion-safe:transition-colors", active && "bg-blue-100")}>
				<Icon className="h-5 w-5" />
				{!!badge && badge > 0 && (
					<span className="absolute -top-0.5 right-1.5 min-w-[18px] rounded-full bg-red-600 px-1 text-center text-[11px] font-semibold leading-[18px] text-white">
						{badge > 99 ? "99+" : badge}
					</span>
				)}
			</span>
			{label}
		</Link>
	);
}
