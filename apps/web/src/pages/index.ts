import type { APIContext } from "astro";
import { localePath } from "~/i18n";
import { preferredLocale } from "~/lib/preferred-locale";

/** Root: sends the visitor to the language their browser asks for. */
export function GET({ request }: APIContext) {
  const locale = preferredLocale(request.headers.get("Accept-Language"));
  return new Response(null, {
    status: 302,
    headers: { Location: localePath(locale), Vary: "Accept-Language", "Cache-Control": "no-store" },
  });
}
