# dsh-nara-credits

[![DeepSeek Harness plugin](https://img.shields.io/badge/DeepSeek%20Harness-plugin-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
[![Requires DSH 0.3.0+](https://img.shields.io/badge/DSH-%E2%89%A50.3.0-4D6BFE?style=flat-square)](https://github.com/deepseek-ai/deepseek-harness)
[![License: MIT](https://img.shields.io/badge/license-MIT-2ea44f?style=flat-square)](LICENSE)

A DeepSeek Harness plugin that adds a **Nara credits** page to Settings for [NaraRouter](https://router.bynara.id), signs the `nara` model provider in with a NaraRouter API key, and keeps the `nara` route's model list in sync with the gateway.

## What it does

The **Nara credits** page in Settings shows, from one live read of `GET https://router.bynara.id/v1/me`:

- **Available credit** in IDR with the gateway's USD equivalent in parentheses
- **Daily token quota** as a remaining / limit bar with its reset time
- **Usage**: requests and tokens today and this month, plus the success rate
- **Key in use** as a masked preview only — the key never reaches the browser
- **Nara models**: how many models the `nara` route carries, when it was last synced, a **Sync models** button and the model ids

The page refreshes when you open it, when the window regains focus, and every minute while it is visible.

Signing in has two entry points:

- **Continue with Google** opens NaraRouter's own OAuth sign-in in a new browser tab (NaraRouter's OAuth client is registered to its own origin, so it cannot return a token to any third-party app).
- **Paste a key**: create or copy a key at `router.bynara.id/keys`, paste it into the page, choose **Sign in**. The Host validates it against the gateway before saving anything.

A valid key is stored under the `NARA_API_KEY` credential reference, which is the reference the `llm-pi-ai` `nara` route reads, so model requests pick it up on the next request without restarting.

**Sign out** deletes the stored key after an inline confirmation — NaraRouter only ever displays a saved key masked, so a deleted key cannot be recovered from the dashboard.

## Nara model sync

The plugin fetches the gateway's OpenAI-compatible `GET https://router.bynara.id/v1/models` listing and writes it to the `nara` provider route as a pi-ai provider row (`llm-pi-ai-nara`) in the profile patch:

- `context_window` → `contextWindow`, `max_output_tokens` → `maxTokens` (when present), `name` → `name`
- `vision: true` → `input: [text, image]`, otherwise `input: [text]`
- the first sync inserts the route (`provider: nara`, display name `NaraRouter`, `api: openai-completions`, `baseURL: https://router.bynara.id/v1`, `apiKeyEnv: NARA_API_KEY`)

Syncing runs at plugin start, after sign-in, and from the **Sync models** button. On each sync new models are added, models the listing dropped are removed, and a model id that stays keeps its configured fields (a tuned context window, reasoning efforts). A sync that changes nothing writes nothing.

The listing answers anonymously, so the route's models update even while signed out; DeepSeek Harness only offers a provider's models in the selector once that provider's key is stored.

## Requirements

- DeepSeek Harness **0.3.0 or newer**
- The `llm-pi-ai` plugin, which serves the provider row this bundle adds
- A writable profile patch, where the model list is stored
- A profile whose credential store is writable; sign-in reports an error instead of pretending to succeed when it is not

## Install

From the DeepSeek Harness host, install the bundle from this directory:

1. In Settings, open the plugin manager / use the `plugin_manager` tool with `install_bundle` pointing at this directory (or add it to a profile with `link:`).
2. Enable the bundle `@local/nara-credits` if it is not already enabled.
3. Refresh the Web GUI and open **Settings → Nara credits**.

For a local profile, add the dependency and bundle entry:

```json
{
  "dependencies": { "@local/nara-credits": "link:/path/to/dsh-nara-credits" },
  "dsh": { "profile": { "bundles": ["@local/nara-credits"] } }
}
```

The bundle row itself is inserted by this package's `cordis.patch.yml`:

```yaml
- insert:
    - id: nara-credits
      name: '@local/nara-credits'
```

## Configuration

No plugin-specific configuration. The key lives in the profile's credential store (`~/.dsh/.credentials.yaml` by default), never in this repository and never in the browser.

## Layout

| File | Role |
|---|---|
| `index.js` | Host half: `/v1/me` read, credential set/unset, model sync, routes |
| `client.js` | Browser half: Settings section and sign-in UI |
| `cordis.patch.yml` | Bundle patch that inserts the plugin row |
| `locale/en.json` | Marketplace metadata and detail-page link |
| `docs/DETAIL.md` | Plugin detail page |

## Notes

- The plugin renders nothing outside Settings; there is no sidebar or account-menu indicator.
- NaraRouter has no third-party OAuth or device-code flow, which is why the plugin pairs a Google sign-in link with key paste rather than trying to complete OAuth itself.
- Model sync is not scheduled; it runs at plugin start, on sign-in, and on **Sync models**.

## License

MIT
