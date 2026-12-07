import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSandboxPleaseProvider } from "../packages/sandboxplease/src/index.js";
import type { SandboxProvider } from "../packages/sdk/src/types.js";

const { sdk, sandbox } = vi.hoisted(() => {
  const sandbox = {
    id: "sandbox-id",
    status: "running",
    exec: vi.fn(),
    kill: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    ports: { url: vi.fn() },
  };
  return {
    sandbox,
    sdk: {
      sandboxes: {
        create: vi.fn().mockResolvedValue(sandbox),
        get: vi.fn().mockResolvedValue(sandbox),
      },
    },
  };
});

vi.mock("sandboxplease", () => ({
  SandboxPlease: vi.fn().mockImplementation(() => sdk),
}));

describe("SandboxPlease provider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sandbox.status = "running";
  });

  it("passes routing, environment and template options to create", async () => {
    const config = {
      sandbox: "auto",
      size: "small",
      provider: { require: ["ports" as const] },
      template: "example/image",
      timeout: 300,
      idleTimeout: 60,
    };
    const provider: SandboxProvider = createSandboxPleaseProvider(config);
    const env = { NODE_ENV: "test" };

    const instance = await provider.create(env, "claude", "/tmp/my work");

    expect(instance.sandboxId).toBe(sandbox.id);
    expect(sdk.sandboxes.create).toHaveBeenCalledWith({ ...config, env });
    expect(sandbox.exec).toHaveBeenCalledWith(
      expect.stringContaining("mkdir -p -- '/tmp/my work'"),
      { check: true }
    );
  });

  it("streams both output channels and returns the command result", async () => {
    const result = { stdout: "out", stderr: "err", exitCode: 7 };
    sandbox.exec.mockImplementationOnce(async (_command, options) => {
      options.onStdout(result.stdout);
      options.onStderr(result.stderr);
      return result;
    });

    const instance = await createSandboxPleaseProvider().create();
    const onStdout = vi.fn();
    const onStderr = vi.fn();

    await expect(instance.commands.run("exit 7", {
      timeoutMs: 1500,
      onStdout,
      onStderr,
    })).resolves.toEqual(result);
    expect(sandbox.exec).toHaveBeenCalledWith("exit 7", {
      timeout: 2,
      onStdout,
      onStderr,
    });
    expect(onStdout).toHaveBeenCalledWith("out");
    expect(onStderr).toHaveBeenCalledWith("err");
  });

  it("rejects background execution before starting a command", async () => {
    const instance = await createSandboxPleaseProvider().create();
    await expect(instance.commands.run("sleep 5", { background: true }))
      .rejects.toThrow("SandboxPlease does not support background commands");
    expect(sandbox.exec).not.toHaveBeenCalled();
  });

  it("kills the sandbox if working directory setup fails", async () => {
    const error = new Error("Permission denied");
    sandbox.exec.mockRejectedValueOnce(error);

    await expect(createSandboxPleaseProvider().create({}, "codex", "/vibe0"))
      .rejects.toBe(error);
    expect(sandbox.kill).toHaveBeenCalledOnce();
  });

  it("resumes paused sandboxes and forwards pause, port, and kill", async () => {
    sandbox.status = "paused";
    sandbox.ports.url.mockResolvedValueOnce("https://sandbox.example");
    const instance = await createSandboxPleaseProvider().resume(sandbox.id);

    expect(sdk.sandboxes.get).toHaveBeenCalledWith(sandbox.id);
    expect(sandbox.resume).toHaveBeenCalledOnce();
    await instance.pause();
    await expect(instance.getHost(3000)).resolves.toBe("https://sandbox.example");
    await instance.kill();
    expect(sandbox.pause).toHaveBeenCalledOnce();
    expect(sandbox.ports.url).toHaveBeenCalledWith(3000);
    expect(sandbox.kill).toHaveBeenCalledOnce();
  });
});
