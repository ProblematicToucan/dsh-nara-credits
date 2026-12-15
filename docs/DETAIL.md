# Nara credits

Shows your **NaraRouter** account on a **Nara credits** page in Settings: available credit, the daily token quota, usage counters, and the key in use. It also signs the `nara` model provider in with an API key.

## What it shows

The **Nara credits** page in Settings reads `GET https://router.bynara.id/v1/me` through the Host, which is the endpoint that answers for an API key:

- **Available credit** in IDR, with the gateway's USD equivalent in parentheses.
- **Daily token quota** as a remaining/limit bar with the reset time.
- **Usage**: requests and tokens today and this month, and the success rate.
- **Key in use**: a masked preview only. The full key never reaches the browser.

The balance lives only on this page — there is no sidebar or account-menu indicator, which keeps the surrounding chrome untouched. The page refreshes when you open it, when the window regains focus, and every minute while it is visible.

## Signing in

NaraRouter does not offer a third-party OAuth or device-code flow. Its Google button is an OAuth client registered to `router.bynara.id` with a callback on that origin, so no other application can receive its result.

Signing in here therefore works the way NaraRouter's own tooling does:

1. **Continue with Google** opens NaraRouter's sign-in in a new tab. The **Open the API keys page** button opens `router.bynara.id/keys` directly if you are already signed in there.
2. Create or copy a key. Keys start with `sk-nry-`. The secret is shown once at creation.
3. Paste the key into the field and choose **Sign in**.

The Host validates the key against the gateway **before** writing anything, so a typo leaves the previous sign-in exactly as it was. A valid key is stored in the credential store as `NARA_API_KEY`, the reference the `nara` route in this profile reads, and the provider uses it on the next request without a restart.

**Sign out** deletes the stored key, and it asks first because that cannot be undone: NaraRouter only ever displays a saved key masked, so a deleted key can never be read back from the dashboard. After signing out, the provider falls back to the `NARA_API_KEY` environment variable if one is set, and model requests fail until you sign in with a fresh key.

## Requirements

- The `llm-pi-ai` plugin must serve a provider whose `apiKeyEnv` is `NARA_API_KEY`. Without that route, signing in still shows the account, but no model uses the key.
- The profile must allow writing that credential. When it does not, sign-in reports that the credential is not writable instead of appearing to succeed.

## Limitations

- The page shows the account the key belongs to. Switching accounts means signing in with a key from the other account.
- The quota figure is the gateway's daily token allowance, not a countdown of credit.
- Tiers, top-ups and invoices stay on the NaraRouter site; **Top up** opens `router.bynara.id/billing`.
