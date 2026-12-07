# @vibe-kit/sandboxplease

SandboxPlease runs VibeKit sandboxes through a single API that routes to multiple
providers.

## Installation

Requires Node.js 20 or later.

```bash
npm install @vibe-kit/sdk @vibe-kit/sandboxplease
```

Set `SANDBOXPLEASE_API_KEY` in your environment, or supply `apiKey` in the
provider config.

```typescript
import { VibeKit } from "@vibe-kit/sdk";
import { createSandboxPleaseProvider } from "@vibe-kit/sandboxplease";

const provider = createSandboxPleaseProvider({
  template: "your-registry/your-agent-image:tag",
  provider: { require: ["ports", "pause", "streaming_exec"] },
  timeout: 900,
});

const vibeKit = new VibeKit().withSandbox(provider);
```

Supply a template with the CLI for the VibeKit agent you configure. For shell
commands alone, you can omit `template` to use the SandboxPlease base image.

See the [SandboxPlease provider guide](https://docs.vibekit.sh/supported-sandboxes/sandboxplease)
for configuration and a command-only example.
