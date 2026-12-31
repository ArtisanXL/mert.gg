import { expect, it } from "vitest";
import { isMcpHost, isPreview, previewPath } from "./host.ts";

it("answers MCP on one hostname only", () => {
  expect(isMcpHost("mcp.mert.gg", false)).toBe(true);
  for (const host of ["mert.gg", "www.mert.gg", "web.example.workers.dev", "abc-web.example.workers.dev", "mcp.mert.gg.example.com", "mcp.localhost", "localhost"]) {
    expect(isMcpHost(host, false), host).toBe(false);
  }
});

it("has a local hostname in development", () => {
  expect(isMcpHost("mcp.localhost", true)).toBe(true);
  expect(isMcpHost("localhost", true)).toBe(false);
});

it("knows previews by their hostname and address", () => {
  const at = (url: string) => isPreview(new Request(url), false);
  expect(at(`https://mcp.mert.gg${previewPath("tr", "a-b")}`)).toBe(true);
  expect(at(`https://mert.gg${previewPath("tr", "a-b")}`)).toBe(false);
  expect(at("https://mcp.mert.gg/tr/blog/a-b/")).toBe(false);
  expect(at("https://mcp.mert.gg/tr/preview/a/b/")).toBe(false);
});
