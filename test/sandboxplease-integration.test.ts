import { describe, expect, it, vi } from "vitest";
import { SandboxPlease } from "sandboxplease";
import { createSandboxPleaseProvider } from "../packages/sandboxplease/dist/index.js";
import { skipIfNoSandboxPleaseKeys, skipTest } from "./helpers/test-utils.js";

describe("SandboxPlease Sandbox", () => {
  it("creates a sandbox, runs commands, gets a port URL, and kills it", async () => {
    if (skipIfNoSandboxPleaseKeys()) {
      return skipTest();
    }

    const client = new SandboxPlease();
    const provider = createSandboxPleaseProvider({
      size: "small",
      timeout: 180,
      provider: {
        only: ["e2b"],
        allow_fallbacks: false,
        require: ["ports", "streaming_exec"],
      },
    });
    const sandbox = await provider.create();
    console.log("Sandbox:", sandbox.sandboxId);

    try {
      const details = await client.sandboxes.get(sandbox.sandboxId);
      console.log("Provider:", details.provider);
      console.log("USD/hour:", details.pricePerHour);
      expect(details.provider).toBe("e2b");

      const onStdout = vi.fn();
      const echo = await sandbox.commands.run("echo 'Hello from SandboxPlease'", {
        onStdout,
        timeoutMs: 10000,
      });
      console.log("echo:", echo.stdout.trim());
      expect(echo.exitCode).toBe(0);
      expect(onStdout.mock.calls.map(([chunk]) => chunk).join("")).toBe(echo.stdout);

      const uname = await sandbox.commands.run("uname -a", { timeoutMs: 10000 });
      console.log("uname -a:", uname.stdout.trim());
      expect(uname.exitCode).toBe(0);
      expect(uname.stdout).toContain("Linux");

      const host = await sandbox.getHost(3000);
      console.log("Port 3000:", host);
      expect(new URL(host).protocol).toMatch(/^https?:$/);
    } finally {
      await sandbox.kill();
      console.log("Killed:", sandbox.sandboxId);
    }

    const ended = await client.sandboxes.get(sandbox.sandboxId);
    console.log("Final status:", ended.status, "| USD billed:", ended.info.cost);
    expect(ended.status).toBe("killed");
  }, 180000);
});
