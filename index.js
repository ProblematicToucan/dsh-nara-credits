/**
 * Host half of nara-credits.
 *
 * Owns everything the browser must not decide: which NaraRouter API key is in
 * use, whether it still authenticates, and the account snapshot rendered in
 * Settings and the account menu.
 *
 * The key itself never reaches the browser. Signing in means resolving a key
 * for the `llm-pi-ai` `nara` route, checking it against `GET /v1/me`, and
 * storing it under that route's credential reference so model requests start
 * using it on the next request without a restart.
 *
 * Key resolution prefers the provider's own reference, so a key saved from
 * Settings or the Models page wins, then the `NARA_API_KEY` fallback the
 * profile row declares, then a stored record from an earlier sign-in.
 */
/** Cordis function-plugin name. */
export const name = 'nara-credits'

/**
 * The browser route carrier, the credential store, and the profile config
 * editor that owns the nara provider row's model list. Authentication is not a
 * service dependency here: the web server authorizes every route from its own
 * `auth` policy (see `respond`).
 */
export const inject = ['webServer', 'credentials', 'configEditor']

/** Gateway base URL; every account read goes through the OpenAI-compatible surface. */
const BASE_URL = 'https://router.bynara.id'

/**
 * Credential reference the profile's `llm-pi-ai` nara route reads.
 *
 * Passed as a plain name: the `credentialRef()` branding helper lives in a
 * package a profile-local plugin cannot resolve from its own directory, while
 * every `credentials` method accepts the string form at runtime.
 */
const KEY_REF = 'NARA_API_KEY'

/** Record holding a signed-in key when the reference is not writable in this profile. */
const RECORD_KEY = 'nara-credits/account'

/** Document-relative routes the browser half posts to. */
const STATUS_PATH = '/nara-credits/status'
const SIGN_IN_PATH = '/nara-credits/sign-in'
const SIGN_OUT_PATH = '/nara-credits/sign-out'
const SYNC_PATH = '/nara-credits/sync-models'

/**
 * The pi-ai provider row that serves Nara models in this profile, and the
 * module that provides it. The row is inserted into the profile patch on the
 * first sync; it is a plain `@deepseek-ai/dsh-llm-pi-ai/provider` row, so the
 * Models page recognizes it as a pi-ai profile and edits it like any other.
 */
const PROVIDER_ROW_ID = 'llm-pi-ai-nara'
const PROVIDER_ROW_MODULE = '@deepseek-ai/dsh-llm-pi-ai/provider'
/** Route key the Models page and model selectors use. */
const PROVIDER_ROUTE = 'nara'
/** Display label in the provider list. */
const PROVIDER_LABEL = 'NaraRouter'
/** Wire protocol the gateway speaks. */
const PROVIDER_API = 'openai-completions'
/** OpenAI-compatible endpoint; model listing lives beside it. */
const PROVIDER_BASE_URL = `${BASE_URL}/v1`

/** Nara keys are `sk-nry-` plus a random secret. */
const KEY_PATTERN = /^sk-nry-[A-Za-z0-9_-]{8,}$/

/** The sign-in body is one key; anything larger is hostile. */
const MAX_BODY_BYTES = 8 * 1024

/** A failure whose status, code, and message travel to the browser unchanged. */
class CreditRefusal extends Error {
  /**
   * @param status - HTTP status for the answered request.
   * @param code - stable machine code the browser may branch on.
   * @param message - user-facing reason.
   */
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

/** JSON response: account facts are live, never cached by the browser. */
function sendJson(res, status, payload) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

/** Collect a bounded request body as UTF-8 text; null past the ceiling (stream drained). */
async function readBoundedBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.byteLength
    if (size > MAX_BODY_BYTES) {
      req.resume()
      return null
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size).toString('utf8')
}

/** Parse the sign-in body: a JSON object carrying one string `apiKey`. */
function parseSignInBody(text) {
  let body
  try {
    body = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null
  return typeof body.apiKey === 'string' ? { apiKey: body.apiKey.trim() } : null
}

/** Read one numeric-or-numeric-string field without trusting its type. */
function num(value) {
  const parsed = typeof value === 'number' ? value : Number.parseFloat(String(value ?? ''))
  return Number.isFinite(parsed) ? parsed : null
}

/**
 * Mask a key for display: the identifier prefix plus a short tail, keeping the
 * whole secret out of the browser and out of logs.
 * @param key - the secret to describe.
 * @returns a non-secret preview.
 */
function maskKey(key) {
  const tail = key.slice(-4)
  return `sk-nry-${'•'.repeat(6)}${tail}`
}

/**
 * Read a live account snapshot from the gateway.
 *
 * `/v1/me` is the one endpoint that answers for an API-key bearer: the
 * dashboard's `/api/*` routes authenticate from a browser cookie instead.
 *
 * @param apiKey - the key to check.
 * @param signal - aborts the request when the caller goes away.
 * @returns the normalized snapshot, or undefined when the key is rejected.
 */
async function fetchAccount(apiKey, signal) {
  let response
  try {
    response = await fetch(`${BASE_URL}/v1/me`, {
      headers: { authorization: `Bearer ${apiKey}`, accept: 'application/json' },
      signal,
    })
  } catch (error) {
    if (signal.aborted) throw error
    throw new CreditRefusal(502, 'gateway-unreachable', 'NaraRouter could not be reached. Check the connection and try again.')
  }
  if (response.status === 401 || response.status === 403) return undefined
  if (!response.ok) {
    throw new CreditRefusal(
      502,
      'gateway-error',
      `NaraRouter answered HTTP ${String(response.status)} for the account request.`,
    )
  }
  let body
  try {
    body = await response.json()
  } catch {
    throw new CreditRefusal(502, 'gateway-error', 'NaraRouter returned a response this page could not read.')
  }
  if (typeof body !== 'object' || body === null) {
    throw new CreditRefusal(502, 'gateway-error', 'NaraRouter returned a response this page could not read.')
  }
  return normalizeSnapshot(body)
}

/**
 * Reduce the gateway payload to the fields the page shows, dropping anything
 * missing rather than inventing a value.
 * @param body - the parsed `/v1/me` object.
 * @returns a JSON-safe snapshot for the browser.
 */
function normalizeSnapshot(body) {
  const credit = body.credit ?? {}
  const quota = body.quota ?? {}
  const usage = body.usage ?? {}
  const account = body.account ?? {}
  return {
    account: {
      email: typeof account.email === 'string' ? account.email : null,
      plan: typeof account.plan === 'string' ? account.plan : null,
    },
    credit: {
      available: num(credit.available) ?? 0,
      held: num(credit.held) ?? 0,
      spendable: num(credit.spendable) ?? num(credit.available) ?? 0,
      currency: typeof credit.currency === 'string' ? credit.currency : 'IDR',
      usdEquivalent: num(credit.usd_equivalent),
    },
    quota: {
      unit: typeof quota.unit === 'string' ? quota.unit : 'tokens',
      remaining: num(quota.remaining),
      limit: num(quota.limit),
      resetAt: typeof quota.reset_at === 'string' ? quota.reset_at : null,
    },
    usage: {
      requestsToday: num(usage.requests_today),
      requestsMonth: num(usage.requests_month),
      successRate: num(usage.success_rate),
      tokensToday: num(usage.tokens_today),
      tokensMonth: num(usage.tokens_month),
      tokensAllTime: num(usage.tokens_all_time),
    },
  }
}

/**
 * Normalize one `/v1/models` row into a pi-ai model profile.
 *
 * The gateway lists `context_window`, `vision`, and occasionally
 * `max_output_tokens`. Reasoning levels are deliberately not guessed: sending a
 * wire-level `reasoning_effort` the gateway does not understand would break
 * requests, so a model keeps whatever a user configured and otherwise carries
 * no reasoning control.
 *
 * @param data - the parsed `data` array of the listing.
 * @returns model profiles keyed by id in listing order, malformed rows skipped.
 */
function normalizeModels(data) {
  const byId = new Map()
  for (const raw of data) {
    if (raw === null || typeof raw !== 'object') continue
    const id = typeof raw.id === 'string' ? raw.id.trim() : ''
    if (id === '' || byId.has(id)) continue
    const entry = { id }
    if (typeof raw.name === 'string' && raw.name.trim() !== '') entry.name = raw.name.trim()
    const contextWindow = num(raw.context_window)
    if (contextWindow !== null && contextWindow > 0) entry.contextWindow = Math.round(contextWindow)
    const maxTokens = num(raw.max_output_tokens)
    if (maxTokens !== null && maxTokens > 0) entry.maxTokens = Math.round(maxTokens)
    entry.input = raw.vision === true ? ['text', 'image'] : ['text']
    byId.set(id, entry)
  }
  return [...byId.values()]
}

/**
 * Fetch the gateway's model listing.
 *
 * The listing answers anonymously on this gateway, so a key that has stopped
 * working does not block the catalog refresh; the account page already reports
 * that key as rejected.
 *
 * @param apiKey - the current key, when signed in.
 * @param signal - caller cancellation.
 * @returns normalized model profiles.
 */
async function fetchModelListing(apiKey, signal) {
  const headersFor = key => (key === undefined
    ? { accept: 'application/json' }
    : { accept: 'application/json', authorization: `Bearer ${key}` })
  const request = key => fetch(`${BASE_URL}/v1/models`, { headers: headersFor(key), signal })
  let response
  try {
    response = await request(apiKey)
    if ((response.status === 401 || response.status === 403) && apiKey !== undefined) {
      response = await request(undefined)
    }
  } catch (error) {
    if (signal.aborted) throw error
    throw new CreditRefusal(502, 'gateway-unreachable', 'NaraRouter could not be reached. Check the connection and try again.')
  }
  if (!response.ok) {
    throw new CreditRefusal(
      502,
      'gateway-error',
      `NaraRouter answered HTTP ${String(response.status)} for the model list.`,
    )
  }
  let body
  try {
    body = await response.json()
  } catch {
    throw new CreditRefusal(502, 'gateway-error', 'NaraRouter returned a model list this page could not read.')
  }
  if (typeof body !== 'object' || body === null || !Array.isArray(body.data)) {
    throw new CreditRefusal(502, 'gateway-error', 'NaraRouter returned a model list this page could not read.')
  }
  const models = normalizeModels(body.data)
  if (models.length === 0) {
    throw new CreditRefusal(502, 'empty-model-list', 'NaraRouter reported no models in its listing.')
  }
  return models
}

/** Structural equality for the raw JSON values compared when skipping a config write. */
function deepEqual(left, right) {
  if (left === right) return true
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return false
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false
    return left.every((value, index) => deepEqual(value, right[index]))
  }
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  if (leftKeys.length !== rightKeys.length) return false
  return leftKeys.every(key => Object.hasOwn(right, key) && deepEqual(left[key], right[key]))
}

/**
 * Find the provider row that currently serves the Nara route.
 *
 * The plugin inserts its row as `llm-pi-ai-nara`, but a profile may already
 * serve the same route from a row the user added or from the adapter row's
 * `providers` dictionary. Matching on the route key rather than on the row id
 * keeps a sync from inserting a second declaration of the same route, whose
 * precedence would then depend on declaration order.
 *
 * @param ctx - Host context carrying `configEditor`.
 * @returns the configuration record for the serving row, or undefined.
 */
function findProviderRow(ctx) {
  const rows = ctx.configEditor.configuration()
  const servesNara = row => {
    const current = row.entry.options.config ?? {}
    const inherited = row.inherited ?? {}
    return current.provider === PROVIDER_ROUTE || inherited.provider === PROVIDER_ROUTE
  }
  // Prefer this plugin's own row so a later sync keeps writing one place.
  return rows.find(row => row.entry.options.id === PROVIDER_ROW_ID) ?? rows.find(servesNara)
}

/**
 * The model list currently configured on the provider row.
 * @param row - a record from `configEditor.configuration()`.
 * @returns the configured models, or an empty list.
 */
function configuredModels(row) {
  const effective = row.entry.options.config?.models
  if (Array.isArray(effective)) return effective
  return Array.isArray(row.inherited?.models) ? row.inherited.models : []
}

/**
 * The model-sync view for the browser: what is registered and how fresh it is.
 * @param ctx - Host context carrying `configEditor`.
 * @param state - in-memory sync state.
 * @returns a JSON-safe summary.
 */
function describeModels(ctx, state) {
  const row = findProviderRow(ctx)
  const models = row === undefined ? [] : configuredModels(row)
  return {
    routeRegistered: row !== undefined,
    count: models.length,
    list: models.map(model => ({ id: model.id, name: typeof model.name === 'string' ? model.name : model.id })),
    syncedAt: state.syncedAt,
    syncing: state.sync !== undefined,
    error: state.error,
  }
}

/**
 * Fetch the gateway's model list and make it the Nara route's model list.
 *
 * The first sync inserts the pi-ai provider row into the profile patch; every
 * later sync edits its `models`. Existing entries keep their configured fields
 * (a tuned context window, reasoning efforts) for ids the listing still offers,
 * and an id the listing dropped is removed.
 *
 * A sync occupies `state.sync` while it runs. A concurrent caller shares that
 * promise instead of starting a second write, because two `configEditor`
 * writes interleaved would race the Loader's reconciliation and fail with
 * "Configuration entry changed during reload". The lock is cleared in a
 * `finally` that runs only after the promise it belongs to settles, so a losing
 * caller can never release it early.
 *
 * @param ctx - Host context carrying `credentials` and `configEditor`.
 * @param state - in-memory sync state.
 * @returns the merged model list.
 */
function syncModels(ctx, state) {
  if (state.sync !== undefined) return state.sync
  const run = (async () => {
    try {
      const resolved = await resolveKey(ctx)
      const listed = await fetchModelListing(resolved?.key, AbortSignal.timeout(20_000))
      const row = findProviderRow(ctx)
      if (row === undefined) {
        await ctx.configEditor.insert({
          id: PROVIDER_ROW_ID,
          name: PROVIDER_ROW_MODULE,
          config: {
            provider: PROVIDER_ROUTE,
            displayName: PROVIDER_LABEL,
            apiKeyEnv: KEY_REF,
            api: PROVIDER_API,
            baseURL: PROVIDER_BASE_URL,
            models: listed,
          },
        })
      } else {
        const existing = configuredModels(row)
        const existingById = new Map(
          existing.filter(model => model !== null && typeof model === 'object' && typeof model.id === 'string')
            .map(model => [model.id, model]),
        )
        const merged = listed.map(model => ({ ...model, ...(existingById.get(model.id) ?? {}) }))
        if (!deepEqual(existing, merged)) {
          await ctx.configEditor.edit(row.entry, (current, inherited) => ({
            ...inherited,
            ...current,
            models: merged,
          }))
        }
      }
      state.syncedAt = new Date().toISOString()
      state.error = null
      return listed
    } catch (error) {
      state.error = error instanceof Error ? error.message : String(error)
      throw error
    } finally {
      if (state.sync === run) state.sync = undefined
    }
  })()
  state.sync = run
  return run
}

/**
 * Attach the model-sync view to one account snapshot.
 * @param ctx - Host context carrying `configEditor`.
 * @param state - in-memory sync state.
 * @param snapshot - the account payload.
 * @returns the payload with a `models` field.
 */
function withModels(ctx, state, snapshot) {
  return { ...snapshot, models: describeModels(ctx, state) }
}

/**
 * Resolve the key currently in force for the nara route.
 *
 * The credential store's `resolve` already applies its own precedence (a
 * stored value outranks the launching environment), so a configured
 * reference is authoritative; the record is the fallback for a profile whose
 * store refuses writes to that reference.
 *
 * @param ctx - Host context carrying `credentials`.
 * @returns the key and where it came from, or undefined when signed out.
 */
async function resolveKey(ctx) {
  const hit = await ctx.credentials.resolve(KEY_REF)
  if (hit !== undefined && typeof hit.value === 'string' && hit.value !== '') {
    return { key: hit.value, source: hit.source ?? 'stored' }
  }
  const record = await ctx.credentials.readRecord(RECORD_KEY)
  if (record !== undefined && record.kind === 'grant') {
    const payload = record.payload
    if (typeof payload === 'object' && payload !== null && typeof payload.apiKey === 'string' && payload.apiKey !== '') {
      return { key: payload.apiKey, source: 'record' }
    }
  }
  return undefined
}

/**
 * The signed-in view: account facts plus a masked key preview. A key that no
 * longer authenticates reports `rejected` instead of pretending to be signed in.
 *
 * @param ctx - Host context.
 * @param state - in-memory model-sync state.
 * @returns the payload for the browser.
 */
async function readStatus(ctx, state) {
  // A successful account read means the gateway is reachable again, so an
  // earlier model-sync failure is no longer the current truth. Without this
  // the panel would keep showing a stale "could not reach" error until the
  // next manual Sync even though everything works.
  state.error = null
  const resolved = await resolveKey(ctx)
  if (resolved === undefined) {
    return withModels(ctx, state, { signedIn: false, signedOutReason: 'no-key' })
  }
  const account = await fetchAccount(resolved.key, AbortSignal.timeout(15_000))
  if (account === undefined) {
    return withModels(ctx, state, { signedIn: true, rejected: true, maskedKey: maskKey(resolved.key), source: resolved.source })
  }
  return withModels(ctx, state, { signedIn: true, rejected: false, maskedKey: maskKey(resolved.key), source: resolved.source, ...account })
}

/**
 * Store a key for the nara route after proving it authenticates.
 *
 * Nothing is written until the gateway accepts the key, so a typo leaves the
 * previous sign-in exactly as it was.
 *
 * @param ctx - Host context carrying `credentials`.
 * @param apiKey - the candidate key from the browser.
 * @returns the fresh account snapshot.
 */
async function signIn(ctx, apiKey) {
  if (!KEY_PATTERN.test(apiKey)) {
    throw new CreditRefusal(400, 'invalid-key-format', 'That does not look like a NaraRouter key. Keys start with sk-nry-.')
  }
  const account = await fetchAccount(apiKey, AbortSignal.timeout(15_000))
  if (account === undefined) {
    throw new CreditRefusal(401, 'key-rejected', 'NaraRouter rejected that key. Copy it again from router.bynara.id/keys.')
  }
  const info = await ctx.credentials.describe(KEY_REF)
  if (!info.writable) {
    throw new CreditRefusal(409, 'not-writable', 'This profile does not allow saving that credential.')
  }
  await ctx.credentials.set(KEY_REF, apiKey)
  // A key written to the reference supersedes any record from an earlier sign-in.
  await ctx.credentials.deleteRecord(RECORD_KEY)
  return { signedIn: true, rejected: false, maskedKey: maskKey(apiKey), source: 'stored', ...account }
}

/**
 * Remove the stored key. The `nara` provider falls back to the environment
 * variable the profile declares, if one is set.
 * @param ctx - Host context carrying `credentials`.
 * @param state - in-memory model-sync state.
 * @returns the resulting status.
 */
async function signOut(ctx, state) {
  await ctx.credentials.unset(KEY_REF)
  await ctx.credentials.deleteRecord(RECORD_KEY)
  return readStatus(ctx, state)
}

/**
 * Send one failure response.
 *
 * A {@link CreditRefusal} carries text written for a person and travels
 * unchanged. Anything else is an internal fault whose message may name a
 * Loader or filesystem detail, so it is logged Host-side and the browser gets a
 * fixed sentence with the code to branch on; the code is all the page needs.
 *
 * @param res - the response to write.
 * @param error - whatever the operation threw.
 * @param message - user-facing text for the internal-fault case.
 */
function sendFailure(res, error, message) {
  if (error instanceof CreditRefusal) {
    sendJson(res, error.status, { ok: false, code: error.code, message: error.message })
    return
  }
  console.warn(`nara-credits: ${error instanceof Error ? error.message : String(error)}`)
  sendJson(res, 500, { ok: false, code: 'failed', message })
}

/**
 * Answer one request on a route the web server already authorized.
 *
 * Authentication is the web server's job since DSH 0.3.0: every registration
 * declares an `auth` policy (default `required`), and the shipped `connection`
 * plugin answers the `webserver/authorize` event for it using the browser
 * session cookie. The removed `connection.requestRejection()` manual fence is
 * what made these handlers throw and return 400 after the upgrade.
 *
 * @param req - the incoming request.
 * @param res - the response to write.
 * @param method - the only method this route accepts.
 * @param run - performs the operation and returns the JSON payload.
 */
async function respond(req, res, method, run) {
  if (req.method !== method) {
    res.statusCode = 405
    res.setHeader('allow', method)
    res.end()
    return
  }
  try {
    sendJson(res, 200, await run())
  } catch (error) {
    sendFailure(res, error, 'The account request failed inside DeepSeek Harness. Its log has the detail.')
  }
}

/**
 * Reject a request whose method is not the one this route serves.
 * @param req - the incoming request.
 * @param res - the response to write.
 * @param method - the only accepted method.
 * @returns true when the request was answered and the caller must stop.
 */
function rejectMethod(req, res, method) {
  if (req.method === method) return false
  res.statusCode = 405
  res.setHeader('allow', method)
  res.end()
  return true
}

/**
 * Register the account and model-sync routes.
 * @param ctx - Host context whose row inserted this plugin.
 */
export function apply(ctx) {
  /** In-memory model-sync state; the configured list itself lives in the profile patch. */
  const state = { syncedAt: null, error: null, sync: undefined }

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: STATUS_PATH,
    auth: 'required',
    handler: (req, res) => respond(req, res, 'GET', () => readStatus(ctx, state)),
  }), `nara-credits: GET ${STATUS_PATH}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: SIGN_IN_PATH,
    auth: 'required',
    handler: async (req, res) => {
      if (rejectMethod(req, res, 'POST')) return
      const essence = String(req.headers['content-type'] ?? '').split(';', 1)[0]?.trim().toLowerCase()
      if (essence !== 'application/json') {
        sendJson(res, 415, { ok: false, code: 'unsupported-media-type', message: 'content-type must be application/json' })
        return
      }
      const body = parseSignInBody(await readBoundedBody(req) ?? '')
      if (body === null) {
        sendJson(res, 400, { ok: false, code: 'bad-request', message: 'The request body must be JSON with a string "apiKey".' })
        return
      }
      try {
        const snapshot = await signIn(ctx, body.apiKey)
        // A new key may belong to a plan with a different model list, so sign-in
        // refreshes the catalog; a failed refresh must not undo the sign-in.
        try {
          await syncModels(ctx, state)
        } catch (error) {
          console.warn(`nara-credits: model sync after sign-in failed: ${error instanceof Error ? error.message : String(error)}`)
        }
        sendJson(res, 200, withModels(ctx, state, snapshot))
      } catch (error) {
        sendFailure(res, error, 'The key was not saved because DeepSeek Harness hit an internal error. Its log has the detail.')
      }
    },
  }), `nara-credits: POST ${SIGN_IN_PATH}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: SIGN_OUT_PATH,
    auth: 'required',
    handler: (req, res) => respond(req, res, 'POST', () => signOut(ctx, state)),
  }), `nara-credits: POST ${SIGN_OUT_PATH}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: SYNC_PATH,
    auth: 'required',
    handler: (req, res) => respond(req, res, 'POST', async () => {
      await syncModels(ctx, state)
      return readStatus(ctx, state)
    }),
  }), `nara-credits: POST ${SYNC_PATH}`)

  // Startup refresh, delayed past boot so the profile patches this plugin reads
  // are fully composed. A config write cannot run inside an in-flight HMR or
  // boot transaction, so a failed attempt retries a few times before it is
  // recorded for the page; a sign-in or button press retries later regardless.
  ctx.effect(() => {
    let timer
    let disposed = false
    let attempt = 0
    const schedule = delay => {
      timer = setTimeout(() => {
        if (disposed) return
        void syncModels(ctx, state).catch(error => {
          if (disposed) return
          attempt += 1
          if (attempt < 5) {
            schedule(4000)
            return
          }
          console.warn(`nara-credits: startup model sync failed: ${error instanceof Error ? error.message : String(error)}`)
        })
      }, delay)
    }
    schedule(1500)
    return () => { disposed = true; clearTimeout(timer) }
  }, 'nara-credits: startup model sync')
}
