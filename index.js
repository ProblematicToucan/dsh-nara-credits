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
 * The browser route carrier and the credential store. Authentication is not a
 * service dependency here: the web server authorizes every route from its own
 * `auth` policy (see `respond`).
 */
export const inject = ['webServer', 'credentials']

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
    modelCount: Array.isArray(body.models) ? body.models.length : null,
  }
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
 * @returns the payload for the browser.
 */
async function readStatus(ctx) {
  const resolved = await resolveKey(ctx)
  if (resolved === undefined) {
    return { signedIn: false, signedOutReason: 'no-key' }
  }
  const account = await fetchAccount(resolved.key, AbortSignal.timeout(15_000))
  if (account === undefined) {
    return { signedIn: true, rejected: true, maskedKey: maskKey(resolved.key), source: resolved.source }
  }
  return { signedIn: true, rejected: false, maskedKey: maskKey(resolved.key), source: resolved.source, ...account }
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
 * @returns the resulting status.
 */
async function signOut(ctx) {
  await ctx.credentials.unset(KEY_REF)
  await ctx.credentials.deleteRecord(RECORD_KEY)
  return readStatus(ctx)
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
    if (error instanceof CreditRefusal) {
      sendJson(res, error.status, { ok: false, code: error.code, message: error.message })
      return
    }
    const message = error instanceof Error ? error.message : String(error)
    console.warn(`nara-credits: ${message}`)
    sendJson(res, 500, { ok: false, code: 'failed', message: `The account request failed: ${message}` })
  }
}

/**
 * Register the three account routes.
 * @param ctx - Host context whose row inserted this plugin.
 */
export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: STATUS_PATH,
    auth: 'required',
    handler: (req, res) => respond(req, res, 'GET', () => readStatus(ctx)),
  }), `nara-credits: GET ${STATUS_PATH}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: SIGN_IN_PATH,
    auth: 'required',
    handler: async (req, res) => {
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('allow', 'POST')
        res.end()
        return
      }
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
        sendJson(res, 200, await signIn(ctx, body.apiKey))
      } catch (error) {
        if (error instanceof CreditRefusal) {
          sendJson(res, error.status, { ok: false, code: error.code, message: error.message })
          return
        }
        const message = error instanceof Error ? error.message : String(error)
        console.warn(`nara-credits: ${message}`)
        sendJson(res, 500, { ok: false, code: 'failed', message: `The key could not be saved: ${message}` })
      }
    },
  }), `nara-credits: POST ${SIGN_IN_PATH}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: SIGN_OUT_PATH,
    auth: 'required',
    handler: (req, res) => respond(req, res, 'POST', () => signOut(ctx)),
  }), `nara-credits: POST ${SIGN_OUT_PATH}`)
}
