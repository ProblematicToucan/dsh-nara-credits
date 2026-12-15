# Nara credits

Shows your **NaraRouter** account on a **Nara credits** page in Settings: available credit, the daily token quota, usage counters, and the key in use. It also connects the **nara** model provider to DeepSeek Harness: it fetches the model list from `https://router.bynara.id/v1/models`, writes it to the `nara` route, and signs in with an API key.

## What it shows

The **Nara credits** page in Settings reads `GET https://router.bynara.id/v1/me` through the Host, which is the endpoint that answers for an API key:

- **Available credit** in IDR, with the gateway's USD equivalent in parentheses.
- **Daily token quota** as a remaining/limit bar with the reset time.
- **Usage**: requests and tokens today and this month, and the success rate.
- **Key in use**: a masked preview only. The full key never reaches the browser.
- **Nara models**: how many models the `nara` route carries, when the list was last synced, a **Sync models** button, and the model ids.

The balance lives only on this page — there is no sidebar or account-menu indicator, which keeps the surrounding chrome untouched. The page refreshes when you open it, when the window regains focus, and every minute while it is visible.

## Nara models

The model list is fetched from the gateway's OpenAI-compatible `GET /v1/models` endpoint. Each entry maps to a pi-ai model profile:

- `context_window` → `contextWindow`
- `max_output_tokens` → `maxTokens`, when the listing includes it
- `name` → `name`
- `vision` → `input: [text, image]` when true, otherwise `input: [text]`

Reasoning levels are not inferred: the listing carries a `reasoning` flag, but the wire-level effort spelling a gateway accepts cannot be derived from it, so a model keeps whatever you configured on the Models page.

The route is a plain `@deepseek-ai/dsh-llm-pi-ai/provider` row (`llm-pi-ai-nara`) in the profile patch. The first sync inserts it with `provider: nara`, display name `NaraRouter`, `api: openai-completions`, `baseURL: https://router.bynara.id/v1`, `apiKeyEnv: NARA_API_KEY`, and the fetched models. Later syncs edit its `models` list:

- New models are added.
- Models the listing no longer offers are removed.
- An id that stays keeps its configured fields (a tuned context window, reasoning efforts); the listing fills only fields the entry lacks.

Syncing runs when the plugin starts (a write that races an HMR transaction is retried), after sign-in, and from the **Sync models** button. A sync whose result matches the stored list writes nothing. The listing answers anonymously on this gateway, so the model list updates even while signed out; the model selector only offers the route's models after a key is stored, which is the provider's own rule.

## Signing in

NaraRouter does not offer a third-party OAuth or device-code flow. Its Google button is an OAuth client registered to `router.bynara.id` with a callback on that origin, so no other application can receive its result.

Signing in here therefore works the way NaraRouter's own tooling does:

1. **Continue with Google** opens NaraRouter's sign-in in a new tab. The **Open the API keys page** button opens `router.bynara.id/keys` directly if you are already signed in there.
2. Create or copy a key. Keys start with `sk-nry-`. The secret is shown once at creation.
3. Paste the key into the field and choose **Sign in**.

The Host validates the key against the gateway **before** writing anything, so a typo leaves the previous sign-in exactly as it was. A valid key is stored in the credential store as `NARA_API_KEY`, the reference the `nara` route reads, and the provider uses it on the next request without a restart.

**Sign out** deletes the stored key, and it asks first because that cannot be undone: NaraRouter only ever displays a saved key masked, so a deleted key can never be read back from the dashboard. After signing out, the provider falls back to the `NARA_API_KEY` environment variable if one is set, and model requests fail until you sign in with a fresh key.

## Requirements

- The `llm-pi-ai` plugin must be present to serve the provider rows this bundle adds.
- The profile patch must be writable: the model list is stored as the `llm-pi-ai-nara` provider row's config.
- The profile must allow writing the `NARA_API_KEY` credential. When it does not, sign-in reports that the credential is not writable instead of appearing to succeed.

## Limitations

- The page shows the account the key belongs to. Switching accounts means signing in with a key from the other account.
- The quota figure is the gateway's daily token allowance, not a countdown of credit.
- Syncing is not scheduled: it runs at plugin start, on sign-in, and when you choose **Sync models**, so a long-running session only picks up new models after one of those.
- Tiers, top-ups and invoices stay on the NaraRouter site; **Top up** opens `router.bynara.id/billing`.
