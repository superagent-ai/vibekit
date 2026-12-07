import {
  SandboxPlease,
  type CreateSandboxParams,
  type Sandbox,
} from "sandboxplease";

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

export type AgentType = "codex" | "claude" | "opencode" | "gemini" | "grok";

export interface SandboxProvider {
  create(
    envs?: Record<string, string>,
    agentType?: AgentType,
    workingDirectory?: string
  ): Promise<SandboxInstance>;
  resume(sandboxId: string): Promise<SandboxInstance>;
}

export interface SandboxPleaseConfig
  extends Pick<
    CreateSandboxParams,
    "sandbox" | "size" | "provider" | "template" | "timeout" | "idleTimeout"
  > {
  apiKey?: string;
}

export class SandboxPleaseSandboxInstance implements SandboxInstance {
  constructor(private sandbox: Sandbox) {}

  get sandboxId(): string {
    return this.sandbox.id;
  }

  get commands(): SandboxCommands {
    return {
      run: async (command, options = {}) => {
        if (options.background) {
          throw new Error("SandboxPlease does not support background commands");
        }

        const { timeoutMs, onStdout, onStderr } = options;
        return this.sandbox.exec(command, {
          timeout:
            timeoutMs === undefined ? undefined : Math.ceil(timeoutMs / 1000),
          onStdout,
          onStderr,
        });
      },
    };
  }

  async kill(): Promise<void> {
    await this.sandbox.kill();
  }

  async pause(): Promise<void> {
    await this.sandbox.pause();
  }

  getHost(port: number): Promise<string> {
    return this.sandbox.ports.url(port);
  }
}

export class SandboxPleaseSandboxProvider implements SandboxProvider {
  private client: SandboxPlease;
  private params: CreateSandboxParams;

  constructor({ apiKey, ...params }: SandboxPleaseConfig) {
    this.client = new SandboxPlease({ apiKey });
    this.params = params;
  }

  async create(
    envs?: Record<string, string>,
    _agentType?: AgentType,
    workingDirectory?: string
  ): Promise<SandboxInstance> {
    const sandbox = await this.client.sandboxes.create({
      ...this.params,
      env: envs,
    });

    if (workingDirectory) {
      const directory = "'" + workingDirectory.replace(/'/g, "'\\''") + "'";
      try {
        await sandbox.exec(
          `(mkdir -p -- ${directory} && test -w ${directory}) || ` +
          `(sudo mkdir -p -- ${directory} && sudo chown "$(id -u):$(id -g)" -- ${directory})`,
          { check: true }
        );
      } catch (error) {
        try {
          await sandbox.kill();
        } catch (cleanupError) {
          throw new AggregateError(
            [error, cleanupError],
            `Failed to set up and kill SandboxPlease sandbox ${sandbox.id}`
          );
        }
        throw error;
      }
    }

    return new SandboxPleaseSandboxInstance(sandbox);
  }

  async resume(sandboxId: string): Promise<SandboxInstance> {
    const sandbox = await this.client.sandboxes.get(sandboxId);
    if (sandbox.status !== "running") {
      await sandbox.resume();
    }
    return new SandboxPleaseSandboxInstance(sandbox);
  }
}

export function createSandboxPleaseProvider(
  config: SandboxPleaseConfig = {}
): SandboxPleaseSandboxProvider {
  return new SandboxPleaseSandboxProvider(config);
}
