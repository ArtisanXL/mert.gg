import { bindings, defineConfig, triggers } from "cf/config";

export default defineConfig(({ isPreview }) => ({
	worker: {
		name: "web",
		compatibilityDate: "2026-08-08",
		compatibilityFlags: [
			"global_fetch_strictly_public",
		],
		entrypoint: "./src/worker.ts",
		// The site and its MCP server. web.<subdomain>.workers.dev stays off.
		domains: ["mert.gg", "mcp.mert.gg"],
		triggers: isPreview ? undefined : [triggers.scheduled({ schedule: "*/5 * * * *" })],
		workersDev: false,
		// Branch previews get a public workers.dev link. Each production version gets one too.
		// Both use the D1 database and R2 bucket below, which are the live ones.
		previewUrls: true,
		observability: {
			enabled: true,
			// Groups repeated exceptions and 5xx responses on the Worker's Issues page.
			issues: { enabled: true },
		},
		env: {
			DB: bindings.d1({
				name: "mert-gg-posts",
				id: "a1fba405-61dd-438a-a990-d78af7f5ff1d",
			}),
			SHARE_IMAGES: bindings.r2({ name: "mert-gg-images" }),
			IMAGES: bindings.images(),
			ASSETS: bindings.assets(),
		},
	},
}));
