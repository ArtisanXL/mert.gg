import { bindings, defineConfig } from "cf/config";

export default defineConfig({
	worker: {
		name: "web",
		compatibilityDate: "2026-08-08",
		compatibilityFlags: [
			"global_fetch_strictly_public",
		],
		entrypoint: "@astrojs/cloudflare/entrypoints/server",
		domains: ["mert.gg"],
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
			ASSETS: bindings.assets(),
		},
	},
});
