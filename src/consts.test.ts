import { afterEach, expect, test, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function site(env: Record<string, string>) {
  for (const key of ["AUTHOR_NAME", "AUTHOR_TWITTER", "AUTHOR_LINKEDIN"]) vi.stubEnv(key, env[key] ?? "");
  return (await import("./consts.ts")).SITE;
}

test("the author comes from the environment", async () => {
  const { title, author, social } = await site({
    AUTHOR_NAME: "Ada Lovelace",
    AUTHOR_TWITTER: "ada",
    AUTHOR_LINKEDIN: "https://www.linkedin.com/in/ada",
  });
  expect(title).toBe("mert.gg — Ada Lovelace");
  expect(author).toMatchObject({ name: "Ada Lovelace", initials: "AL", handle: "@ada" });
  expect(social.map((link) => link.href)).toEqual([
    "https://github.com/artisanxl",
    "https://twitter.com/ada",
    "https://www.linkedin.com/in/ada",
  ]);
});

test("without the variables the site has no personal details", async () => {
  const { title, author, social } = await site({});
  expect(title).toBe("mert.gg");
  expect(author).toMatchObject({ name: "mert.gg", initials: "M", handle: undefined });
  expect(social.map((link) => link.label)).toEqual(["GitHub"]);
});
