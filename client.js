/**
 * Browser half of nara-credits.
 *
 * Renders one Settings section from a single live snapshot served by this
 * package's Host. The browser never holds the API key:
 * it posts a pasted key once, and the Host stores it and reports only a masked
 * preview afterwards. Nothing renders outside Settings — the balance is a page,
 * not a permanent sidebar ornament.
 *
 * Sign-in mirrors what NaraRouter offers today. Their Google button is an OAuth
 * client registered to `router.bynara.id` with its callback on that origin, so
 * this page opens it in a new tab and finishes the sign-in with the key the
 * user copies from the dashboard's API keys page.
 */
window.__ModuleLoader__.load({
  id: '@local/nara-credits',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** Client locale namespace owned by this package. */
    const NS = 'nara-credits'
    /** Where a signed-in account starts, and where they top up. */
    const BILLING_URL = 'https://router.bynara.id/billing'
    const KEYS_URL = 'https://router.bynara.id/keys'
    const GOOGLE_URL = 'https://router.bynara.id/api/auth/google/start'
    /** Document-relative forms of the Host routes. */
    const STATUS_ROUTE = 'nara-credits/status'
    const SIGN_IN_ROUTE = 'nara-credits/sign-in'
    const SIGN_OUT_ROUTE = 'nara-credits/sign-out'
    const SYNC_ROUTE = 'nara-credits/sync-models'
    /** How often a visible panel re-reads the balance. */
    const REFRESH_MS = 60_000

    /** English copy; every other locale falls back to these keys. */
    const DICTIONARY = {
      'nav.title': 'Nara credits',
      'title': 'NaraRouter',
      'subtitle': 'Credit balance, usage quota and sign-in for the Nara model gateway.',
      'status.loading': 'Reading your NaraRouter account...',
      'status.signedOut': 'Not signed in to NaraRouter.',
      'status.rejected': 'The saved NaraRouter key is no longer accepted. Sign in again with a current key.',
      'status.error': 'The account could not be read.',
      'credit.label': 'Available credit',
      'credit.held': 'On hold: {amount}',
      'credit.spendable': 'Spendable: {amount}',
      'quota.label': 'Daily token quota',
      'quota.value': '{remaining} of {limit} left',
      'quota.resets': 'Resets {when}',
      'usage.title': 'Usage',
      'usage.requestsToday': 'Requests today',
      'usage.requestsMonth': 'Requests this month',
      'usage.tokensToday': 'Tokens today',
      'usage.tokensMonth': 'Tokens this month',
      'usage.successRate': 'Success rate',
      'usage.models': 'Models available',
      'plan.label': 'Plan',
      'plan.free': 'Free',
      'account.key': 'Key in use',
      'account.source.file': 'saved in DeepSeek Harness',
      'account.source.env': 'from the NARA_API_KEY environment variable',
      'account.source.stored': 'saved in DeepSeek Harness',
      'account.source.record': 'saved by this plugin',
      'signIn.title': 'Sign in with Nara',
      'signIn.hint': 'Create and copy a key at router.bynara.id/keys, then paste it here. DeepSeek Harness validates it before saving.',
      'signIn.google': 'Continue with Google',
      'signIn.manual': 'Open the API keys page',
      'signIn.placeholder': 'sk-nry-...',
      'signIn.submit': 'Sign in',
      'signIn.pending': 'Checking...',
      'signIn.invalid': 'Enter a key that starts with sk-nry-.',
      'signIn.failed': 'The key could not be saved.',
      'signIn.hintTitle': 'How to get a key',
      'signIn.hintStep1': 'Open the API keys page and create a key. The secret is shown once.',
      'signIn.hintStep2': 'Copy it and paste it in the field above.',
      'password.show': 'Show key',
      'password.hide': 'Hide key',
      'actions.refresh': 'Refresh',
      'actions.billing': 'Top up',
      'actions.signOut': 'Sign out',
      'actions.signingOut': 'Signing out...',
      'signOut.confirm': 'Sign out and delete the saved key? The nara provider stops working until you sign in again, and NaraRouter never shows a saved key twice, so this cannot be undone.',
      'signOut.confirmYes': 'Delete the key',
      'signOut.confirmNo': 'Keep it',
      'models.title': 'Nara models',
      'models.hint': 'Fetches the model list from NaraRouter and writes it to the nara route in DeepSeek Harness, so the model selector stays current.',
      'models.count': '{count} models on the nara route',
      'models.countOne': '1 model on the nara route',
      'models.empty': 'No models are registered yet. Sync to fetch the current list.',
      'models.routeMissing': 'The nara provider route is not in this profile yet. Syncing adds it.',
      'models.synced': 'Last synced {when}',
      'models.neverSynced': 'Never synced in this session',
      'models.listSummary': 'Show the {count} model ids',
      'models.sync': 'Sync models',
      'models.syncing': 'Syncing...',
      'actions.retry': 'Retry',
    }

    /**
     * One live snapshot shared by both slots. `status` tracks the in-flight
     * read so the panel can distinguish "loading" from "signed out".
     */
    function createStore() {
      let value = { status: 'idle', data: null, error: null }
      const listeners = new Set()
      return {
        getSnapshot: () => value,
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        set(next) {
          value = next
          for (const listener of [...listeners]) listener()
        },
      }
    }

    /** Format an IDR amount the Indonesian way: dot thousands, comma decimals. */
    const idrFormat = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    const usdFormat = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    const compactFormat = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })

    /**
     * @param snapshot - a normalized account payload, or null.
     * @returns the primary IDR amount, or null.
     */
    function idrText(snapshot) {
      if (snapshot === null || typeof snapshot.credit?.spendable !== 'number') return null
      return `Rp ${idrFormat.format(snapshot.credit.spendable)}`
    }

    /**
     * @param snapshot - a normalized account payload, or null.
     * @returns the parenthesized USD equivalent, or '' when the gateway omits it.
     */
    function usdText(snapshot) {
      const usd = snapshot?.credit?.usdEquivalent
      return typeof usd === 'number' ? `(≈ $${usdFormat.format(usd)})` : ''
    }

    /** Compact token counts: 49.3M, 1.5B. */
    function tokensText(value) {
      if (typeof value !== 'number') return '—'
      return value >= 1_000_000 ? `${compactFormat.format(value)}` : new Intl.NumberFormat('en-US').format(value)
    }

    /** A short absolute reset time in the reader's own time zone. */
    function resetText(iso) {
      if (typeof iso !== 'string') return null
      const date = new Date(iso)
      if (Number.isNaN(date.getTime())) return null
      return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    }

    /**
     * Panel styles. Colors come only from `--dsw-alias-*` tokens so light and
     * dark themes follow the host; layout follows the shipped settings cards.
     */
    const STYLES = [
      '.nrc-panel{display:flex;flex-direction:column;gap:16px;max-width:720px}',
      '.nrc-card{box-sizing:border-box;display:flex;flex-direction:column;gap:14px;padding:16px;border-radius:var(--dsw-radius-panel,12px);background:var(--dsw-alias-bg-layer-2);border:var(--dsh-hairline-width,.5px) solid var(--dsw-alias-border-l2)}',
      '.nrc-row{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}',
      '.nrc-row-label{font-size:14px;line-height:22px;color:var(--dsw-alias-label-secondary)}',
      '.nrc-row-value{font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary);text-align:right;overflow-wrap:anywhere}',
      '.nrc-hero{display:flex;flex-direction:column;gap:2px}',
      '.nrc-hero-amount{font-size:26px;line-height:34px;font-weight:600;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}',
      '.nrc-hero-usd{font-size:13px;line-height:20px;color:var(--dsw-alias-label-tertiary)}',
      '.nrc-label{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.nrc-head{display:flex;align-items:center;gap:10px}',
      '.nrc-dot{width:8px;height:8px;border-radius:50%;flex:none;background:var(--dsw-alias-state-success-primary)}',
      '.nrc-dot-off{background:var(--dsw-alias-label-tertiary)}',
      '.nrc-dot-warn{background:var(--dsw-alias-state-warn-primary)}',
      '.nrc-title{font-size:15px;line-height:23px;font-weight:500;color:var(--dsw-alias-label-primary)}',
      '.nrc-muted{font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}',
      '.nrc-error{font-size:13px;line-height:20px;color:var(--dsw-alias-state-error-primary)}',
      '.nrc-bar{height:6px;border-radius:3px;background:var(--dsw-alias-bg-layer-3);overflow:hidden}',
      '.nrc-bar-fill{height:100%;border-radius:3px;background:var(--dsw-alias-brand-primary)}',
      '.nrc-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}',
      '.nrc-stat{display:flex;flex-direction:column;gap:2px;padding:10px 12px;border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-layer-3)}',
      '.nrc-stat-value{font-size:16px;line-height:24px;font-weight:500;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}',
      '.nrc-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
      '.nrc-button{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px;padding:0 12px;border:0;border-radius:var(--dsw-radius-md,8px);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;cursor:pointer;box-shadow:inset 0 0 0 var(--dsh-hairline-width,.5px) var(--dsw-alias-border-l3)}',
      '.nrc-button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}',
      '.nrc-button:disabled{cursor:not-allowed;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary);box-shadow:none}',
      '.nrc-button:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:2px}',
      // The primary button inverts the text color pair instead of using a brand
      // accent: `--dsw-alias-brand-primary` (and `--dsw-alias-button-primary-fill`,
      // which aliases it) resolves to the near-white foreground in the dark theme,
      // so pairing it with the old `--dsw-alias-label-on-brand` -- a token that does
      // not exist, so it fell back to white -- produced white on white at 1.05:1.
      // Filling with `label-primary` and writing in `bg-layer-1` keeps the ratio
      // well above 4.5:1 in both themes (>= 11:1 measured).
      '.nrc-button-primary{background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-layer-1);font-weight:500;box-shadow:none}',
      // Repeats the fill on purpose: the generic `:hover` rule is more specific
      // than `.nrc-button-primary`, so the base fill would otherwise be replaced
      // by the translucent hover wash and the text would drop out again.
      '.nrc-button-primary:hover:not(:disabled){background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-layer-1);filter:brightness(.92)}',
      '.nrc-button-danger:not(:disabled){color:var(--dsw-alias-state-error-primary)}',
      '.nrc-input-row{display:flex;gap:8px;align-items:center}',
      '.nrc-input{box-sizing:border-box;flex:1;height:32px;padding:0 10px;border:0;border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;box-shadow:inset 0 0 0 var(--dsh-hairline-width,.5px) var(--dsw-alias-border-l3)}',
      '.nrc-input:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:1px}',
      '.nrc-link{color:var(--dsw-alias-brand-primary);text-decoration:none;cursor:pointer;background:none;border:0;padding:0;font:inherit;font-size:13px}',
      '.nrc-link:hover{text-decoration:underline}',
      '.nrc-badge{display:inline-flex;align-items:center;gap:6px;padding:2px 8px;border-radius:999px;background:var(--dsw-alias-bg-layer-3);font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}',
      '.nrc-rejected{display:flex;flex-direction:column;gap:8px}',
      '.nrc-confirm{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-layer-3)}',
      '.nrc-models{display:flex;flex-direction:column;gap:6px}',
      '.nrc-models-summary{cursor:pointer;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}',
      '.nrc-model-list{box-sizing:border-box;margin:0;padding-left:18px;display:flex;flex-direction:column;gap:3px;max-height:240px;overflow:auto;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
    ].join('\n')

    /** Small wallet glyph for the Settings nav entry. */
    function WalletIcon({ size = 16, active = false }) {
      return h('svg', {
        viewBox: '0 0 16 16', width: size, height: size, 'aria-hidden': true, focusable: 'false',
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round',
        opacity: active ? 1 : 0.85,
      },
        h('rect', { x: 1.8, y: 3.6, width: 12.4, height: 9, rx: 2 }),
        h('path', { d: 'M1.8 6.4h12.4' }),
        h('circle', { cx: 11.3, cy: 9.6, r: 0.9, fill: 'currentColor', stroke: 'none' }))
    }

    /** One label/value row. */
    function Row({ label, children }) {
      return h('div', { className: 'nrc-row' },
        h('span', { className: 'nrc-row-label' }, label),
        h('span', { className: 'nrc-row-value' }, children))
    }

    /** One compact statistic tile. */
    function Stat({ label, value }) {
      return h('div', { className: 'nrc-stat' },
        h('span', { className: 'nrc-label' }, label),
        h('span', { className: 'nrc-stat-value' }, value))
    }

    /**
     * Sign-out is the one destructive action here: it deletes the key the
     * `nara` provider authenticates with, and a deleted key cannot be recovered
     * because NaraRouter only ever displays secrets masked. It therefore asks
     * first, in place, instead of acting on a single click.
     *
     * @param props - the snapshot, the Host calls, and the locale seat.
     * @returns the signed-in account card.
     */
    function AccountCard({ data, t, busy, onRefresh, onSignOut }) {
      const [confirming, setConfirming] = React.useState(false)
      const reset = resetText(data.quota?.resetAt)
      const remaining = data.quota?.remaining
      const limit = data.quota?.limit
      const ratio = typeof remaining === 'number' && typeof limit === 'number' && limit > 0
        ? Math.max(0, Math.min(1, remaining / limit)) : null
      const email = data.account?.email
      return h('div', { className: 'nrc-card' },
        h('div', { className: 'nrc-head' },
          h('span', { className: data.rejected === true ? 'nrc-dot nrc-dot-warn' : 'nrc-dot' }),
          h('span', { className: 'nrc-title' }, email ?? t('title')),
          data.account?.plan === 'free' ? h('span', { className: 'nrc-badge' }, t('plan.free')) : null),
        data.rejected === true
          ? h('p', { className: 'nrc-error', role: 'alert' }, t('status.rejected'))
          : null,
        h('div', { className: 'nrc-hero' },
          h('span', { className: 'nrc-label' }, t('credit.label')),
          h('span', { className: 'nrc-hero-amount' }, idrText(data) ?? '—'),
          h('span', { className: 'nrc-hero-usd' }, usdText(data))),
        h('div', null,
          typeof remaining === 'number' && typeof limit === 'number'
            ? h(React.Fragment, null,
              h('div', { className: 'nrc-row' },
                h('span', { className: 'nrc-row-label' }, t('quota.label')),
                h('span', { className: 'nrc-row-value' },
                  t('quota.value', { remaining: tokensText(remaining), limit: tokensText(limit) }))),
              ratio === null ? null : h('div', {
                className: 'nrc-bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100,
                'aria-valuenow': Math.round(ratio * 100),
              }, h('div', { className: 'nrc-bar-fill', style: { width: `${String(Math.round(ratio * 100))}%` } })),
              reset === null ? null : h('span', { className: 'nrc-muted' }, t('quota.resets', { when: reset })))
            : null),
        h('div', { className: 'nrc-grid' },
          h(Stat, { label: t('usage.requestsToday'), value: tokensText(data.usage?.requestsToday) }),
          h(Stat, { label: t('usage.tokensToday'), value: tokensText(data.usage?.tokensToday) }),
          h(Stat, { label: t('usage.tokensMonth'), value: tokensText(data.usage?.tokensMonth) }),
          h(Stat, {
            label: t('usage.successRate'),
            value: typeof data.usage?.successRate === 'number'
              ? `${(data.usage.successRate * 100).toFixed(1)}%` : '—',
          })),
        h(Row, { label: t('account.key') },
          h('span', null, data.maskedKey ?? '—', ' ',
            h('span', { className: 'nrc-muted' }, t(`account.source.${String(data.source ?? 'stored')}`)))),
        h('div', { className: 'nrc-actions' },
          h('button', { type: 'button', className: 'nrc-button', disabled: busy, onClick: onRefresh }, t('actions.refresh')),
          h('a', { className: 'nrc-button', href: BILLING_URL, target: '_blank', rel: 'noreferrer' }, t('actions.billing')),
          confirming
            ? null
            : h('button', {
              type: 'button', className: 'nrc-button nrc-button-danger', disabled: busy,
              onClick: () => { setConfirming(true) },
            }, busy ? t('actions.signingOut') : t('actions.signOut'))),
        confirming
          ? h('div', { className: 'nrc-confirm' },
            h('p', { className: 'nrc-muted' }, t('signOut.confirm')),
            h('div', { className: 'nrc-actions' },
              h('button', {
                type: 'button', className: 'nrc-button nrc-button-danger', disabled: busy,
                onClick: () => { setConfirming(false); onSignOut() },
              }, busy ? t('actions.signingOut') : t('signOut.confirmYes')),
              h('button', {
                type: 'button', className: 'nrc-button', disabled: busy,
                onClick: () => { setConfirming(false) },
              }, t('signOut.confirmNo'))))
          : null)
    }

    /**
     * @param props - the Host calls and the locale seat.
     * @returns the sign-in card, including the Google and key options.
     */
    function SignInCard({ t, busy, error, onSignIn }) {
      const [draft, setDraft] = React.useState('')
      const [revealed, setRevealed] = React.useState(false)
      const [localError, setLocalError] = React.useState(null)
      const submit = event => {
        event.preventDefault()
        const key = draft.trim()
        if (!/^sk-nry-\S{8,}$/.test(key)) {
          setLocalError(t('signIn.invalid'))
          return
        }
        setLocalError(null)
        onSignIn(key)
      }
      const failure = localError ?? error
      return h('form', { className: 'nrc-card', onSubmit: submit },
        h('div', { className: 'nrc-head' },
          h('span', { className: 'nrc-dot nrc-dot-off' }),
          h('span', { className: 'nrc-title' }, t('signIn.title'))),
        h('p', { className: 'nrc-muted' }, t('signIn.hint')),
        h('div', { className: 'nrc-actions' },
          h('a', { className: 'nrc-button', href: GOOGLE_URL, target: '_blank', rel: 'noreferrer' }, t('signIn.google')),
          h('a', { className: 'nrc-button', href: KEYS_URL, target: '_blank', rel: 'noreferrer' }, t('signIn.manual'))),
        h('div', { className: 'nrc-input-row' },
          h('input', {
            className: 'nrc-input',
            type: revealed ? 'text' : 'password',
            value: draft,
            placeholder: t('signIn.placeholder'),
            'aria-label': t('signIn.placeholder'),
            autoComplete: 'off',
            spellCheck: false,
            onChange: event => { setDraft(event.target.value); setLocalError(null) },
          }),
          h('button', {
            type: 'button', className: 'nrc-button',
            onClick: () => { setRevealed(current => !current) },
          }, revealed ? t('password.hide') : t('password.show')),
          h('button', {
            type: 'submit', className: 'nrc-button nrc-button-primary', disabled: busy,
          }, busy ? t('signIn.pending') : t('signIn.submit'))),
        failure === null ? null : h('p', { className: 'nrc-error', role: 'alert' }, failure))
    }

    /**
     * The model-sync card: how many models the nara route carries, when it was
     * last fetched, and the button that fetches the gateway's current listing.
     * @param props - the snapshot's models view, the Host call, and the locale seat.
     * @returns the card.
     */
    function ModelsCard({ models, t, busy, error, onSync }) {
      const count = typeof models?.count === 'number' ? models.count : 0
      const synced = resetText(models?.syncedAt)
      const failure = error ?? (typeof models?.error === 'string' && models.error !== '' ? models.error : null)
      const countText = count === 1 ? t('models.countOne') : t('models.count', { count: String(count) })
      const list = Array.isArray(models?.list) ? models.list : []
      return h('div', { className: 'nrc-card' },
        h('div', { className: 'nrc-head' },
          h('span', { className: 'nrc-dot' }),
          h('span', { className: 'nrc-title' }, t('models.title'))),
        h('p', { className: 'nrc-muted' }, t('models.hint')),
        h('div', { className: 'nrc-row' },
          h('span', { className: 'nrc-row-label' }, count === 0 ? t('models.empty') : countText),
          h('span', { className: 'nrc-row-value' }, synced === null ? t('models.neverSynced') : t('models.synced', { when: synced }))),
        models?.routeRegistered === false ? h('p', { className: 'nrc-muted' }, t('models.routeMissing')) : null,
        failure === null ? null : h('p', { className: 'nrc-error', role: 'alert' }, failure),
        h('div', { className: 'nrc-actions' },
          h('button', { type: 'button', className: 'nrc-button', disabled: busy, onClick: onSync },
            busy ? t('models.syncing') : t('models.sync'))),
        list.length === 0
          ? null
          : h('details', { className: 'nrc-models' },
            h('summary', { className: 'nrc-models-summary' }, t('models.listSummary', { count: String(list.length) })),
            h('ul', { className: 'nrc-model-list' },
              list.map(model => h('li', { key: model.id },
                model.name && model.name !== model.id ? `${model.name} (${model.id})` : model.id)))))
    }

    /**
     * The `settings.section` entry: one page titled Nara credits.
     * @param props - the snapshot hook, the Host calls, and the locale seat.
     * @returns the settings page.
     */
    function NaraCreditsSection({ useStore, actions, t }) {
      const { status, data, error } = useStore(value => value)
      const [busy, setBusy] = React.useState(false)
      const [actionError, setActionError] = React.useState(null)
      const [failed, setFailed] = React.useState(false)
      const run = async (operation) => {
        setBusy(true)
        setActionError(null)
        try {
          await operation()
        } catch (reason) {
          setActionError(reason instanceof Error && reason.message ? reason.message : t('signIn.failed'))
        } finally {
          setBusy(false)
        }
      }
      const signIn = key => run(() => actions.signIn(key))
      const signOut = () => run(() => actions.signOut())
      const [modelsBusy, setModelsBusy] = React.useState(false)
      const [modelsError, setModelsError] = React.useState(null)
      const syncModels = () => {
        setModelsBusy(true)
        setModelsError(null)
        actions.syncModels()
          .catch(reason => {
            setModelsError(reason instanceof Error && reason.message ? reason.message : t('status.error'))
          })
          .finally(() => { setModelsBusy(false) })
      }
      const refresh = () => {
        setFailed(false)
        actions.refresh().catch(() => { setFailed(true) })
      }
      return h(React.Fragment, null,
        h('style', null, STYLES),
        h('div', { className: 'nrc-panel' },
          h('div', null,
            h('h1', { className: 'nrc-title', style: { fontSize: '18px', lineHeight: '26px' } }, t('title')),
            h('p', { className: 'nrc-muted', style: { marginTop: '2px' } }, t('subtitle'))),
          status === 'loading' && data === null
            ? h('div', { className: 'nrc-card' }, h('p', { className: 'nrc-muted' }, t('status.loading')))
            : null,
          status === 'error' && data === null
            ? h('div', { className: 'nrc-card nrc-rejected' },
              h('p', { className: 'nrc-error', role: 'alert' }, error ?? t('status.error')),
              h('div', { className: 'nrc-actions' },
                h('button', { type: 'button', className: 'nrc-button', disabled: busy, onClick: refresh }, t('actions.retry'))))
            : null,
          data !== null && data.signedIn === true
            ? h(React.Fragment, null,
              h(AccountCard, { data, t, busy, onRefresh: refresh, onSignOut: signOut }),
              actionError === null ? null : h('p', { className: 'nrc-error', role: 'alert' }, actionError),
              failed ? h('p', { className: 'nrc-error', role: 'alert' }, t('status.error')) : null)
            : null,
          data !== null && data.signedIn !== true
            ? h(React.Fragment, null,
              status === 'error' && error !== null
                ? h('p', { className: 'nrc-error', role: 'alert' }, error) : null,
              h(SignInCard, { t, busy, error: actionError, onSignIn: signIn }))
            : null,
          data === null
            ? null
            : h(ModelsCard, { models: data.models, t, busy: modelsBusy, error: modelsError, onSync: syncModels })))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        const store = createStore()
        ctx.effect(() => ctx.locale.register(NS, 'en', DICTIONARY), 'nara-credits: locale')

        /** One read at a time; a newer request supersedes an older one. */
        let inFlight = null
        const refresh = () => {
          inFlight?.abort()
          const controller = new AbortController()
          inFlight = controller
          store.set({ ...store.getSnapshot(), status: store.getSnapshot().data === null ? 'loading' : 'refreshing' })
          return fetch(STATUS_ROUTE, { headers: { accept: 'application/json' }, signal: controller.signal })
            .then(response => {
              if (controller.signal.aborted) return undefined
              if (!response.ok) throw new Error(`${t('status.error')} (HTTP ${String(response.status)})`)
              return response.json()
            })
            .then(payload => {
              if (payload === undefined || controller.signal.aborted) return
              store.set({ status: 'ready', data: payload, error: null })
            })
            .catch(reason => {
              if (controller.signal.aborted) return
              store.set({ ...store.getSnapshot(), status: 'error', error: reason instanceof Error ? reason.message : String(reason) })
            })
            .finally(() => {
              if (inFlight === controller) inFlight = null
            })
        }

        /** POST one Host operation and adopt the returned snapshot. */
        const post = async (route, body) => {
          const response = await fetch(route, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            ...body === undefined ? {} : { body: JSON.stringify(body) },
          })
          let payload = null
          try {
            payload = await response.json()
          } catch {
            // A bodyless refusal still reports the HTTP status below.
          }
          if (!response.ok) {
            throw new Error(payload && typeof payload.message === 'string'
              ? payload.message
              : `${t('signIn.failed')} (HTTP ${String(response.status)})`)
          }
          store.set({ status: 'ready', data: payload, error: null })
          return payload
        }

        const actions = {
          refresh,
          signIn: apiKey => post(SIGN_IN_ROUTE, { apiKey }),
          signOut: () => post(SIGN_OUT_ROUTE),
          syncModels: () => post(SYNC_ROUTE),
        }

        // Refreshing on mount keeps the page honest across restarts, and the
        // interval only runs while the tab is visible.
        ctx.effect(() => {
          refresh()
          const onVisible = () => { if (document.visibilityState === 'visible') refresh() }
          const onFocus = () => { refresh() }
          document.addEventListener('visibilitychange', onVisible)
          window.addEventListener('focus', onFocus)
          const timer = setInterval(() => {
            if (document.visibilityState === 'visible') refresh()
          }, REFRESH_MS)
          return () => {
            clearInterval(timer)
            document.removeEventListener('visibilitychange', onVisible)
            window.removeEventListener('focus', onFocus)
            inFlight?.abort()
          }
        }, 'nara-credits: account polling')

        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'nara-credits',
          order: 25,
          label: () => t('nav.title'),
          locale: NS,
          inject: () => ({ hooks: { store }, actions }),
        }, NaraCreditsSection))

        ctx.slots.inject('settings.section.icon', () => ctx.slots.register(
          { name: 'settings.section.icon', id: 'nara-credits' },
          WalletIcon,
        ))
      },
    }
  },
})
