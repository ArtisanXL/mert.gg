import { expect, it } from "vitest";
import { isMcpHost } from "./host.ts";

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
