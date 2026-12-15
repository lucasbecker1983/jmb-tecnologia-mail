import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
	return {
		name: "JMB Tecnologia Mail",
		short_name: "JMB Mail",
		description: "E-mail, agenda e arquivos da JMB Tecnologia.",
		lang: "pt-BR",
		dir: "ltr",
		// Identidade nova (14/12): celulares que guardaram o atalho antigo achavam que o app
		// já estava instalado e não ofereciam instalar. Não trocar de novo sem motivo: muda o
		// app instalado de todo mundo.
		id: "/jmb-mail",
		scope: "/",
		start_url: "/inbox?app=pwa",
		display: "standalone",
		orientation: "portrait",
		background_color: "#04163c",
		theme_color: "#eef1f6",
		categories: ["productivity", "business"],
		icons: [
			{ src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
			{ src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
			{ src: "/icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
			{ src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
		],
		shortcuts: [
			{ name: "Caixa de entrada", url: "/inbox", icons: [{ src: "/icon-96.png", sizes: "96x96", type: "image/png" }] },
			{ name: "Escrever e-mail", url: "/compose", icons: [{ src: "/icon-96.png", sizes: "96x96", type: "image/png" }] },
			{ name: "Agenda", url: "/calendar", icons: [{ src: "/icon-96.png", sizes: "96x96", type: "image/png" }] },
		],
	};
}
