# @vibe-kit/floo

Floo sandbox provider for VibeKit.

Floo runs isolated code-execution sandboxes through its API: a sandbox's files need no machine, and a micro-VM attaches only while a command runs. This package implements the same sandbox provider interface as `@vibe-kit/e2b`, speaking the Floo sandbox wire protocol directly (the protocol the Python `floo-sandbox` SDK implements), so it has no SDK dependency.

## Installation

```bash
npm install @vibe-kit/floo
```

## Usage

```typescript
import { VibeKit } from "@vibe-kit/sdk";
import { createFlooProvider } from "@vibe-kit/floo";

// Create the Floo provider with configuration
const flooProvider = createFlooProvider({
  apiKey: process.env.FLOO_KEY!,
  // image: "superagentai/vibekit-claude:1.0", // optional, will be auto-selected based on agent
});

// Create the VibeKit instance with the provider
const vibeKit = new VibeKit()
  .withAgent({
    type: "claude",
    provider: "anthropic",
    apiKey: process.env.ANTHROPIC_API_KEY!,
    model: "claude-3-5-sonnet-20241022",
  })
  .withSandbox(flooProvider) // Pass the provider instance
  .withWorkingDirectory("/var/custom-workdir") // Optional: specify working directory
  .withSecrets({
    // Any environment variables for the sandbox
    NODE_ENV: "development",
  });

// Use the configured instance
const response = await vibeKit.generateCode("Create a simple React component");
console.log(response);
```

## Configuration

The Floo provider accepts the following configuration:

- `apiKey` (required): Your Floo API key. In the examples it comes from the `FLOO_KEY` environment variable.
- `apiUrl` (optional): Floo API base URL. Defaults to `https://api.getfloo.com`.
- `orgId` (optional): The org the calls act in, sent as `X-Floo-Org-Id`. Only needed when the key belongs to a person rather than one org.
- `appName` (optional): Floo app the sandboxes are created under. Defaults to `vibekit`.
- `image` (optional): Docker image to run. If not provided, it will be auto-selected based on the agent type, using the same images as the Daytona and Modal providers:
  - `claude` → `superagentai/vibekit-claude:1.0`
  - `opencode` → `superagentai/vibekit-opencode:1.0`
  - `gemini` → `superagentai/vibekit-gemini:1.1`
  - `grok` → `superagentai/vibekit-grok-cli:1.0`
  - `codex` → `superagentai/vibekit-codex:1.0`
- `encryptedPorts` (optional): Ports Floo forwards on a public HTTPS name, returned by `getHost(port)`.

## Features

- Automatic image selection based on agent type
- Support for background command execution
- 1-hour timeout for long-running operations
- Sandbox pause/resume functionality (sandboxes are created persistent so `pause()` works)
- Port forwarding support through Floo tunnels
- Custom working directory support (automatically created)

## Requirements

- Node.js 18+
- Floo API key

## License

MIT
