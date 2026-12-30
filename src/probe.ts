import astro from "@astrojs/cloudflare/entrypoints/server";

const post = "# Merhaba\n\n\"tırnak\" *vurgu*\n\n" + ["js", "ts", "php", "bash", "sql", "json", "yaml", "blade"].map((l) => "```" + l + "\nconst $a = 'ş'; // x\n```\n").join("\n");
const image = { title: "Şu İstanbul'da uzun bir başlık: Laravel kuyrukları ve zaman aşımları", tags: ["Laravel", "Ölçüm"], locale: "tr" };

const hash = async (data: Uint8Array<ArrayBuffer>) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))].map((byte) => byte.toString(16).padStart(2, "0")).join("");

export default {
  async fetch(request: Request, env: unknown, ctx: ExecutionContext): Promise<Response> {
    if (new URL(request.url).pathname !== "/__probe/") return astro.fetch(request as never, env as never, ctx as never);
    const [{ createRenderer }, { shareImageDrawing }] = await Promise.all([
      import("./lib/markdown.ts"),
      import("./lib/share-image-worker.ts"),
    ]);
    const html = await (await createRenderer())(post);
    const png = await (await shareImageDrawing())(image);
    return Response.json(
      { html: await hash(new TextEncoder().encode(html)), png: await hash(png) },
      { headers: { "Cache-Control": "no-store" } },
    );
  },
};
