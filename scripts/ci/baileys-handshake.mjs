/**
 * Canary: does WhatsApp still accept the WhatsApp Web version provider-baileys
 * would use?
 *
 * Informational only. This script never publishes, never pairs a device, sends
 * no message and reads no credential: it opens a socket with a throwaway auth
 * state in a temp dir and waits for the first QR, which only arrives once
 * WhatsApp accepts the handshake.
 *
 * It probes two arms and says which one produced each result:
 *   - `bundled`: `DEFAULT_CONNECTION_CONFIG.version` shipped by the installed
 *     baileys release (the provider's last-resort fallback).
 *   - `live`:    the version the provider would actually resolve at runtime.
 *     `resolveWaVersion()` (packages/provider-baileys/src/waVersion.ts) tries the
 *     manual `WA_VERSION` override, then `fetchLatestBaileysVersion()`, then
 *     `fetchLatestWaWebVersion()`; there is no user config in CI, so this arm does
 *     the two lookups in that order and records which one answered.
 *
 * `baileys` is a dependency of the provider and pnpm does not hoist it, so the
 * script must run from the provider package:
 *   cd packages/provider-baileys && node ../../scripts/ci/baileys-handshake.mjs
 *
 * Exit codes:
 *   0  at least one arm got a QR (WhatsApp accepted that version)
 *   1  every arm was rejected with 405: the real alarm, nobody can connect
 *   2  no arm reached a verdict (network down, timeout, unexpected error):
 *      a canary problem, not a product problem
 *
 * The last line is one JSON object the workflow greps:
 *   summary={"bundled":{...},"live":{...},"verdict":"accepted|rejected|inconclusive"}
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Hard bound for one arm; a QR arrives in a few seconds when WA accepts. */
const SOCKET_TIMEOUT_MS = 45_000
/** Bound for one version lookup, looser than the provider's 5 s for slow CI runners. */
const LOOKUP_TIMEOUT_MS = 10_000
/** Bound for closing a socket; teardown must never hang the run. */
const CLOSE_TIMEOUT_MS = 5_000

const silentLogger = {
    level: 'silent',
    child: () => silentLogger,
    trace() {},
    debug() {},
    info() {},
    warn() {},
    error() {},
    fatal() {},
}

const arms = {
    bundled: { version: null, outcome: 'other', status: null },
    live: { source: null, version: null, outcome: 'other', status: null },
}
const notes = { bundled: 'arm did not run', live: 'arm did not run' }
let baileys
let finished = false

const log = (message) => process.stdout.write(`${message}\n`)

const format = (version) => (Array.isArray(version) ? version.join('.') : null)

/** Accepts only a real WA Web version: three non-negative safe integers. */
const parseVersion = (input) => {
    if (!Array.isArray(input) || input.length !== 3) return null
    const version = input.map(Number)
    return version.every((part) => Number.isSafeInteger(part) && part >= 0) ? version : null
}

/** Resolves with `fallback` instead of waiting longer than `ms`, and never leaks the timer. */
const withTimeout = async (promise, ms, fallback) => {
    let timer
    const timeout = new Promise((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms)
        timer.unref?.()
    })
    try {
        return await Promise.race([promise, timeout])
    } finally {
        clearTimeout(timer)
    }
}

/**
 * ESM resolves a bare specifier from this file's location (scripts/ci/), where
 * `baileys` does not exist. Resolve it from the working directory instead, which
 * is the provider package that depends on it.
 */
const loadBaileys = async () => {
    const requireFromCwd = createRequire(join(process.cwd(), 'baileys-handshake.cjs'))
    const entry = requireFromCwd.resolve('baileys')
    return import(pathToFileURL(entry).href)
}

/**
 * The provider's own lookup order: Baileys-recommended version, then the live
 * WhatsApp Web version. Returns the first usable answer and its source.
 */
const resolveLiveVersion = async () => {
    const candidates = [
        ['baileys', () => baileys.fetchLatestBaileysVersion()],
        ['wa-web', () => baileys.fetchLatestWaWebVersion({})],
    ]
    for (const [source, fetcher] of candidates) {
        let result
        try {
            result = await withTimeout(Promise.resolve().then(fetcher), LOOKUP_TIMEOUT_MS, undefined)
        } catch (error) {
            log(`baileys-handshake | live | ${source} lookup failed: ${error?.message ?? error}`)
            continue
        }
        if (!result) {
            log(`baileys-handshake | live | ${source} lookup timed out after ${LOOKUP_TIMEOUT_MS} ms`)
            continue
        }
        if (result.error) {
            log(`baileys-handshake | live | ${source} lookup returned an error: ${result.error.message ?? result.error}`)
            continue
        }
        const version = parseVersion(result.version)
        if (!version) {
            log(`baileys-handshake | live | ${source} lookup returned no usable version`)
            continue
        }
        return { source, version }
    }
    return null
}

/**
 * Opens one socket with a throwaway auth state and classifies the outcome:
 * `qr` (handshake accepted), `405` (version rejected) or `other` (any other
 * close, timeout or error, with the status code when there is one).
 */
const probe = async (version) => {
    const dir = await mkdtemp(join(tmpdir(), 'baileys-handshake-'))
    let sock
    try {
        const { state } = await baileys.useMultiFileAuthState(dir)
        return await new Promise((resolve) => {
            let settled = false
            const settle = (result) => {
                if (settled) return
                settled = true
                clearTimeout(timer)
                resolve(result)
            }
            const timer = setTimeout(
                () => settle({ outcome: 'other', status: null, note: `timeout after ${SOCKET_TIMEOUT_MS} ms` }),
                SOCKET_TIMEOUT_MS
            )
            // `connection` stays undefined for the initial updates; only a QR or a
            // close decide the arm.
            const onUpdate = ({ connection, lastDisconnect, qr }) => {
                if (qr) return settle({ outcome: 'qr', status: null, note: 'QR issued, WhatsApp accepted the handshake' })
                if (connection !== 'close') return
                const error = lastDisconnect?.error
                const status = error?.output?.statusCode ?? error?.statusCode
                const code = typeof status === 'number' ? status : null
                if (code === 405) {
                    return settle({ outcome: '405', status: code, note: 'Connection Failure, version rejected' })
                }
                return settle({
                    outcome: 'other',
                    status: code,
                    note: `closed with status ${code ?? 'unknown'}${error?.message ? `: ${error.message}` : ''}`,
                })
            }
            Promise.resolve()
                .then(() => baileys.default({ auth: state, version, logger: silentLogger }))
                .then((socket) => {
                    sock = socket
                    if (settled) return
                    socket.ev.on('connection.update', onUpdate)
                })
                .catch((error) => settle({ outcome: 'other', status: null, note: `error: ${error?.message ?? error}` }))
        })
    } finally {
        try {
            sock?.ev.removeAllListeners('connection.update')
        } catch {
            // The socket may already be torn down; nothing left to detach.
        }
        try {
            await withTimeout(Promise.resolve().then(() => sock?.end(undefined)), CLOSE_TIMEOUT_MS, undefined)
        } catch {
            // A socket that refuses to close cleanly is already reported by the arm outcome.
        }
        try {
            await rm(dir, { recursive: true, force: true })
        } catch (error) {
            log(`baileys-handshake | warning | could not remove ${dir}: ${error?.message ?? error}`)
        }
    }
}

const decide = () => {
    if (arms.bundled.outcome === 'qr' || arms.live.outcome === 'qr') {
        return { code: 0, verdict: 'accepted', why: 'WhatsApp accepted at least one candidate version' }
    }
    // A live lookup that never answered leaves that arm without a verdict, so the
    // 405 of the bundled arm alone is not enough to claim nobody can connect.
    if (arms.bundled.outcome === '405' && arms.live.outcome === '405') {
        return { code: 1, verdict: 'rejected', why: 'every candidate version was rejected with 405' }
    }
    return { code: 2, verdict: 'inconclusive', why: 'no arm reached a verdict' }
}

/** Prints the summary exactly once and exits; every path ends here or through process.exit. */
const finish = () => {
    if (finished) return
    finished = true
    const { code, verdict, why } = decide()
    log(
        `baileys-handshake | bundled | version ${arms.bundled.version ?? 'none'} | ${arms.bundled.outcome} | ${notes.bundled}`
    )
    log(
        `baileys-handshake | live | source ${arms.live.source ?? 'none'} | version ${arms.live.version ?? 'none'} | ${arms.live.outcome} | ${notes.live}`
    )
    log(`baileys-handshake | verdict ${verdict} (exit ${code}): ${why}`)
    log(`summary=${JSON.stringify({ bundled: arms.bundled, live: arms.live, verdict })}`)
    process.exit(code)
}

// Node's default for an uncaught error is exit code 1, which would masquerade as
// "every arm was rejected". Route both to the canary exit code instead.
process.on('uncaughtException', (error) => {
    log(`baileys-handshake | error | unexpected exception: ${error?.message ?? error}`)
    finish()
})
process.on('unhandledRejection', (reason) => {
    log(`baileys-handshake | error | unhandled rejection: ${reason?.message ?? reason}`)
    finish()
})

const main = async () => {
    try {
        baileys = await loadBaileys()
    } catch (error) {
        notes.bundled = `cannot resolve baileys from ${process.cwd()}: ${error?.message ?? error}`
        notes.live = notes.bundled
        return
    }

    const bundled = parseVersion(baileys.DEFAULT_CONNECTION_CONFIG?.version)
    if (!bundled) {
        notes.bundled = 'installed baileys release ships no usable DEFAULT_CONNECTION_CONFIG.version'
    } else {
        arms.bundled.version = format(bundled)
        const result = await probe(bundled)
        arms.bundled.outcome = result.outcome
        arms.bundled.status = result.status
        notes.bundled = result.note
    }

    const live = await resolveLiveVersion()
    if (!live) {
        notes.live = 'no version lookup answered, the arm never opened a socket'
    } else {
        arms.live.source = live.source
        arms.live.version = format(live.version)
        const result = await probe(live.version)
        arms.live.outcome = result.outcome
        arms.live.status = result.status
        notes.live = result.note
    }
}

main()
    .then(finish)
    .catch((error) => {
        log(`baileys-handshake | error | ${error?.message ?? error}`)
        finish()
    })
