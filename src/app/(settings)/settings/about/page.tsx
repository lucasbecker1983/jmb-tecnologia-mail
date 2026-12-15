import { getServerTranslator } from "@/lib/i18n/server";
import { APP_VERSION } from "@/lib/app-version";
import { AppModeValue } from "@/components/pwa-install-banner";

/** Endereço público do código desta edição. É a oferta exigida pela AGPLv3 (seção 13): não remover. */
const SOURCE_URL = "https://github.com/lucasbecker1983/jmb-tecnologia-mail";
const UPSTREAM_URL = "https://github.com/hieunc229/mailflare";
const LICENSE_URL = "https://www.gnu.org/licenses/agpl-3.0.html";

export default async function AboutSettingsPage() {
	const t = await getServerTranslator();
	return <div className="space-y-8 py-4">
		<section className="space-y-4">
			<div>
				<h1 className="text-xl font-semibold text-neutral-900">{t("settingsPage.about.title")}</h1>
				<p className="mt-1 text-sm text-neutral-500">{t("settingsPage.about.description")}</p>
			</div>
			<div className="space-y-4 rounded-3xl bg-white p-6 text-sm text-neutral-700">
				<dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
					<dt className="text-neutral-500">{t("settingsPage.about.product")}</dt>
					<dd className="font-medium text-neutral-900">JMB Tecnologia Mail</dd>
					<dt className="text-neutral-500">{t("settingsPage.about.version")}</dt>
					<dd className="font-mono text-neutral-900">v{APP_VERSION}</dd>
					<dt className="text-neutral-500">{t("settingsPage.about.appMode")}</dt>
					<AppModeValue />
					<dt className="text-neutral-500">{t("settingsPage.about.developedBy")}</dt>
					<dd>
						<a href="https://jmbtecnologia.com.br" target="_blank" rel="noreferrer" className="font-medium text-neutral-900 hover:underline">JMB Tecnologia</a>
					</dd>
				</dl>
			</div>
		</section>
		<section className="space-y-4">
			<h2 className="text-base font-semibold text-neutral-900">{t("settingsPage.about.licenseTitle")}</h2>
			<div className="space-y-3 rounded-3xl bg-white p-6 text-sm text-neutral-700">
				<p>
					{t("settingsPage.about.licenseText")}{" "}
					<a href={UPSTREAM_URL} target="_blank" rel="noreferrer" className="text-neutral-900 underline">Mailflare</a>
					{" · "}
					<a href={LICENSE_URL} target="_blank" rel="noreferrer" className="text-neutral-900 underline">GNU AGPLv3</a>
				</p>
				<p>
					{t("settingsPage.about.sourceText")}{" "}
					<a href={SOURCE_URL} target="_blank" rel="noreferrer" className="break-all font-medium text-neutral-900 underline">{SOURCE_URL.replace("https://", "")}</a>
				</p>
			</div>
		</section>
	</div>;
}
