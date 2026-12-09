// Floo sandbox provider for VibeKit.
//
// Floo runs isolated code-execution sandboxes through its API at
// https://api.getfloo.com. There is no JavaScript SDK for Floo sandboxes yet:
// the published SDK is the Python package "floo-sandbox" on PyPI. This provider
// speaks the same wire protocol that package implements (read from its source,
// floo-sandbox 0.2.0, carrier.py / wire.py):
//
//   POST {apiUrl}/v1/sandbox/<call>
//   Authorization: Bearer <apiKey>
//   Floo-Sandbox-Wire: 1
//   Content-Type: application/octet-stream
//   Body: one line of JSON (the call arguments), then any payload bytes.
//   The answer has the same shape: one line of JSON, then payload bytes.
//
// A command run answers with output chunks ([file descriptor, byte size]
// pairs whose bytes follow in the payload); the rest of a running command's
// output is polled with the "output" call until it reports `ended`.

// Define the interfaces we need from the SDK
export interface SandboxExecutionResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface SandboxCommandOptions {
  timeoutMs?: number;
  background?: boolean;
  onStdout?: (data: string) => void;
  onStderr?: (data: string) => void;
}

export interface SandboxCommands {
  run(
    command: string,
    options?: SandboxCommandOptions
  ): Promise<SandboxExecutionResult>;
}

export interface SandboxInstance {
  sandboxId: string;
  commands: SandboxCommands;
  kill(): Promise<void>;
  pause(): Promise<void>;
  getHost(port: number): Promise<string>;
}

export interface SandboxProvider {
  create(
    envs?: Record<string, string>,
    agentType?: "codex" | "claude" | "opencode" | "gemini" | "grok",
    workingDirectory?: string
  ): Promise<SandboxInstance>;
  resume(sandboxId: string): Promise<SandboxInstance>;
}

export type AgentType = "codex" | "claude" | "opencode" | "gemini" | "grok";

export interface FlooConfig {
  apiKey: string;
  /** Floo API base URL. Defaults to "https://api.getfloo.com". */
  apiUrl?: string;
  /** Org the calls act in, sent as X-Floo-Org-Id. Only needed for a person's key. */
  orgId?: string;
  /** Floo app the sandboxes are created under. Defaults to "vibekit". */
  appName?: string;
  /** Docker image to run. If not provided, it is auto-selected based on the agent type. */
  image?: string;
  /** Ports Floo should forward on a public HTTPS name. */
  encryptedPorts?: number[];
}

const DEFAULT_API_URL = "https://api.getfloo.com";
const WIRE_VERSION = "1";
// How long one "output" call waits for a command to print or end, in seconds.
const WAIT_SECONDS = 20;

// Helper function to get Docker image based on agent type, as in the
// Daytona and Modal providers.
const getDockerImageFromAgentType = (agentType?: AgentType) => {
  if (agentType === "codex") {
    return "superagentai/vibekit-codex:1.0";
  } else if (agentType === "claude") {
    return "superagentai/vibekit-claude:1.0";
  } else if (agentType === "opencode") {
    return "superagentai/vibekit-opencode:1.0";
  } else if (agentType === "gemini") {
    return "superagentai/vibekit-gemini:1.1";
  } else if (agentType === "grok") {
    return "superagentai/vibekit-grok-cli:1.0";
  }
  return "ubuntu:22.04";
};

type FlooAnswer = {
  fields: Record<string, unknown>;
  payload: Uint8Array;
};

// Minimal client for the Floo sandbox wire protocol described above.
class FlooClient {
  constructor(private config: FlooConfig) {}

  async call(
    name: string,
    args: Record<string, unknown> = {},
    payload: Uint8Array = new Uint8Array()
  ): Promise<FlooAnswer> {
    const base = (this.config.apiUrl || DEFAULT_API_URL).replace(/\/$/, "");
    const body = new Uint8Array(
      new TextEncoder().encode(JSON.stringify(args)).length + 1 + payload.length
    );
    body.set(new TextEncoder().encode(JSON.stringify(args)), 0);
    body[body.length - payload.length - 1] = 0x0a; // "\n" after the JSON line
    body.set(payload, body.length - payload.length);

    const response = await fetch(`${base}/v1/sandbox/${name}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.config.apiKey}`,
        "Content-Type": "application/octet-stream",
        "Floo-Sandbox-Wire": WIRE_VERSION,
        "User-Agent": "floo-sandbox",
        ...(this.config.orgId ? { "X-Floo-Org-Id": this.config.orgId } : {}),
      },
      body,
    });

    const raw = new Uint8Array(await response.arrayBuffer());
    const newline = raw.indexOf(0x0a);
    const line =
      newline === -1 ? raw : raw.subarray(0, newline);
    let fields: Record<string, unknown> = {};
    try {
      fields = JSON.parse(new TextDecoder().decode(line));
    } catch {
      throw new Error(
        `Floo sandbox call "${name}" failed with HTTP ${response.status}`
      );
    }
    if (!response.ok || "error" in fields) {
      throw new Error(
        `Floo sandbox call "${name}" failed: ${JSON.stringify(fields.error ?? fields)}`
      );
    }
    return { fields, payload: newline === -1 ? new Uint8Array() : raw.subarray(newline + 1) };
  }
}

// Collect the output chunks an answer holds, following the Python SDK:
// `chunks` is a list of [file descriptor, byte size] pairs (1 = stdout,
// 2 = stderr) whose bytes follow in order in the payload. Returns how many
// chunks the answer held, which is where the next "output" call asks from.
function collectChunks(
  answer: FlooAnswer,
  onChunk: (fd: number, text: string) => void
): number {
  const chunks = Array.isArray(answer.fields.chunks)
    ? (answer.fields.chunks as [number, number][])
    : [];
  let offset = 0;
  for (const [fd, size] of chunks) {
    const bytes = answer.payload.subarray(offset, offset + size);
    offset += size;
    if (bytes.length > 0) {
      onChunk(fd, new TextDecoder().decode(bytes));
    }
  }
  return chunks.length;
}

// Floo implementation
export class FlooSandboxInstance implements SandboxInstance {
  constructor(
    private client: FlooClient,
    public sandboxId: string
  ) {}

  get commands(): SandboxCommands {
    return {
      run: async (command: string, options?: SandboxCommandOptions) => {
        let stdout = "";
        let stderr = "";
        const onChunk = (fd: number, text: string) => {
          if (fd === 1) {
            stdout += text;
            options?.onStdout?.(text);
          } else {
            stderr += text;
            options?.onStderr?.(text);
          }
        };

        const started = await this.client.call("run", {
          sandbox_id: this.sandboxId,
          args: ["bash", "-c", command],
          workdir: null,
          env: {},
          timeout: options?.timeoutMs ? options.timeoutMs / 1000 : null,
        });
        const processId = started.fields.process_id as string;
        let taken = collectChunks(started, onChunk);
        let ended = Boolean(started.fields.ended);
        let returnCode =
          typeof started.fields.returncode === "number"
            ? started.fields.returncode
            : null;

        if (options?.background) {
          return {
            exitCode: 0,
            stdout: "Background command started successfully",
            stderr: "",
          };
        }

        // Poll for the rest of the output until the command ends.
        while (!ended) {
          const answer = await this.client.call("output", {
            sandbox_id: this.sandboxId,
            process_id: processId,
            after: taken,
            seconds: WAIT_SECONDS,
          });
          const from =
            typeof answer.fields.after === "number"
              ? answer.fields.after
              : taken;
          taken = from + collectChunks(answer, onChunk);
          ended = Boolean(answer.fields.ended);
          if (typeof answer.fields.returncode === "number") {
            returnCode = answer.fields.returncode;
          }
        }

        return { exitCode: returnCode ?? 0, stdout, stderr };
      },
    };
  }

  async kill(): Promise<void> {
    await this.client.call("terminate", { sandbox_id: this.sandboxId });
  }

  async pause(): Promise<void> {
    await this.client.call("pause", { sandbox_id: this.sandboxId });
  }

  async getHost(port: number): Promise<string> {
    const { fields } = await this.client.call("tunnels", {
      sandbox_id: this.sandboxId,
    });
    const tunnels = (fields.tunnels ?? {}) as Record<
      string,
      { host: string; port: number }
    >;
    const tunnel = tunnels[String(port)];
    if (!tunnel) {
      throw new Error(`Port ${port} not found in Floo sandbox tunnels`);
    }
    return `https://${tunnel.host}${tunnel.port === 443 ? "" : `:${tunnel.port}`}`;
  }
}

export class FlooSandboxProvider implements SandboxProvider {
  constructor(private config: FlooConfig) {}

  async create(
    envs?: Record<string, string>,
    agentType?: AgentType,
    workingDirectory?: string
  ): Promise<SandboxInstance> {
    const client = new FlooClient(this.config);
    const image = this.config.image || getDockerImageFromAgentType(agentType);
    const dockerfile = `FROM ${image}\n`;

    const app = await client.call("app", {
      name: this.config.appName || "vibekit",
      create_if_missing: true,
    });

    // The first build of an image can take minutes, and no one call waits
    // that long, so ask until Floo reports it built (as the Python SDK does).
    let built = false;
    while (!built) {
      const answer = await client.call("image", {
        dockerfile,
        seconds: WAIT_SECONDS,
      });
      built = Boolean(answer.fields.built);
    }

    const created = await client.call("create", {
      app_id: app.fields.app_id,
      timeout: 3600, // 1 hour in seconds
      dockerfile,
      // Persistent so pause() works, as on E2B.
      persistent: true,
      ...(envs ? { env: envs } : {}),
      ...(this.config.encryptedPorts?.length
        ? { ports: this.config.encryptedPorts }
        : {}),
    });
    const instance = new FlooSandboxInstance(
      client,
      created.fields.sandbox_id as string
    );

    // Set up working directory if specified
    if (workingDirectory) {
      await instance.commands.run(
        `mkdir -p ${workingDirectory}`
      );
    }

    return instance;
  }

  async resume(sandboxId: string): Promise<SandboxInstance> {
    const client = new FlooClient(this.config);
    // Confirm the sandbox is still known, then have a paused one's machine
    // run again. A sandbox that was not paused needs no resume call.
    await client.call("session", { sandbox_id: sandboxId });
    try {
      await client.call("resume", { sandbox_id: sandboxId });
    } catch {
      // Not paused: the sandbox is already running.
    }
    return new FlooSandboxInstance(client, sandboxId);
  }
}

export function createFlooProvider(config: FlooConfig): FlooSandboxProvider {
  return new FlooSandboxProvider(config);
}
