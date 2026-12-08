/**
 * LAYER: Test fixture
 * Contains: BaileysContractProbe
 * Rules: Reads the installed baileys release in a child process and prints one JSON report.
 * BigO: O(1) score:5
 * keywords: [BaileysContractProbe, RuntimeContract, ProtoRoundtrip]
 * GOAL: Surface a baileys release that keeps export names but changes runtime values or payload shape.
 *
 * baileys ships ESM-only while the provider suite is compiled as CJS by ts-jest, so the
 * real release can only be loaded by Node itself. The test suite runs this file with
 * `execFileSync(process.execPath, [probePath], { cwd: packageDir })` and asserts on the
 * stdout JSON; nothing here is mocked.
 *
 * `BAILEYS_CONTRACT_MODULE` overrides the specifier under test (an absolute file path is
 * accepted) so the stub fixture can inject a broken release on purpose.
 */
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const DEFAULT_SPECIFIER = 'baileys'

/** Value exports the provider consumes (see src/baileyWrapper.ts). */
const MANIFEST = [
    'makeWASocket',
    'useMultiFileAuthState',
    'DisconnectReason',
    'proto',
    'makeCacheableSignalKeyStore',
    'getAggregateVotesInPollMessage',
    'Browsers',
    'downloadMediaMessage',
    'fetchLatestBaileysVersion',
    'fetchLatestWaWebVersion',
    'isJidGroup',
    'isJidBroadcast',
    'isLidUser',
]

/**
 * Members of `DisconnectReason` that src/bailey.ts compares against a status code:
 * loggedOut / connectionReplaced are handled inline in `connection.update`, and the
 * rest form the reconnectable allow-list of `shouldReconnect`. 405 is a literal
 * (`WA_VERSION_REJECTED`), not a `DisconnectReason` member, so it is not listed.
 */
const BRANCHED_REASONS = [
    'loggedOut',
    'connectionReplaced',
    'connectionClosed',
    'connectionLost',
    'timedOut',
    'badSession',
    'restartRequired',
]

/**
 * Message shapes the provider reads: plain text (`conversation`), quoted/extended text,
 * ephemeral-wrapped text, an image with mimetype/caption, and a voice note.
 */
const ROUNDTRIP_CASES = [
    { name: 'conversation', message: { conversation: 'plain text' } },
    { name: 'extendedTextMessage', message: { extendedTextMessage: { text: 'quoted text' } } },
    {
        name: 'ephemeralMessage',
        message: { ephemeralMessage: { message: { extendedTextMessage: { text: 'ephemeral text' } } } },
    },
    { name: 'imageMessage', message: { imageMessage: { mimetype: 'image/jpeg', caption: 'photo caption' } } },
    { name: 'audioMessage', message: { audioMessage: { mimetype: 'audio/ogg; codecs=opus', ptt: true } } },
]

const isPathSpecifier = (specifier) => specifier.startsWith('.') || specifier.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(specifier)

const loadModule = async (specifier) => {
    const target = isPathSpecifier(specifier) ? pathToFileURL(resolve(specifier)).href : specifier
    return import(target)
}

const describeExport = (namespace, name) => {
    const present = Boolean(namespace) && name in namespace && namespace[name] !== undefined
    if (!present) return { present: false, type: 'undefined' }
    const value = namespace[name]
    return { present: true, type: value === null ? 'null' : typeof value }
}

/** Flatten a decoded proto message into dotted field paths so a rename shows up as a diff. */
const flattenFields = (value, prefix = '', out = {}) => {
    if (value === null || value === undefined) return out
    if (value instanceof Uint8Array) {
        out[prefix] = `<bytes:${value.length}>`
        return out
    }
    if (Array.isArray(value)) {
        value.forEach((item, index) => flattenFields(item, `${prefix}[${index}]`, out))
        return out
    }
    if (typeof value === 'object') {
        for (const [key, nested] of Object.entries(value)) {
            flattenFields(nested, prefix ? `${prefix}.${key}` : key, out)
        }
        return out
    }
    out[prefix] = value
    return out
}

const buildRoundtrips = (proto) => {
    const encoder = proto?.Message?.encode
    const decoder = proto?.Message?.decode
    if (typeof encoder !== 'function' || typeof decoder !== 'function') {
        return { available: false, error: 'proto.Message.encode/decode is not callable', cases: [] }
    }

    try {
        const cases = ROUNDTRIP_CASES.map(({ name, message }) => {
            const encoded = encoder(message).finish()
            const decoded = decoder(encoded)
            return { name, byteLength: encoded.length, fields: flattenFields(decoded) }
        })
        return { available: true, error: null, cases }
    } catch (error) {
        return { available: false, error: `${error?.name}: ${error?.message}`, cases: [] }
    }
}

const buildReport = async () => {
    const specifier = process.env.BAILEYS_CONTRACT_MODULE || DEFAULT_SPECIFIER
    const baileys = await loadModule(specifier)

    const symbols = Object.fromEntries(MANIFEST.map((name) => [name, describeExport(baileys, name)]))

    const disconnectReason = Object.fromEntries(
        BRANCHED_REASONS.map((name) => {
            const described = describeExport(baileys.DisconnectReason, name)
            const value = described.present ? baileys.DisconnectReason[name] : null
            return [name, { ...described, value }]
        })
    )

    return {
        module: specifier,
        symbols,
        defaultExport: describeExport(baileys, 'default'),
        disconnectReason,
        protoRoundtrip: buildRoundtrips(baileys.proto),
    }
}

try {
    const report = await buildReport()
    process.stdout.write(`${JSON.stringify(report)}\n`)
} catch (error) {
    const report = {
        module: process.env.BAILEYS_CONTRACT_MODULE || DEFAULT_SPECIFIER,
        error: `${error?.name}: ${error?.message}`,
    }
    process.stdout.write(`${JSON.stringify(report)}\n`)
    process.exitCode = 1
}
