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
import { createHash } from 'node:crypto'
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
 * Message shapes the provider reads. `codec` names the baileys proto type to encode with:
 * `Message` for `proto.IMessage` content, `WebMessageInfo` for the envelope fields that live
 * on `proto.IWebMessageInfo` (`messageStubParameters`, `pollUpdates`).
 *
 * Every entry mirrors a path `src/bailey.ts` (or the `baileyContentType` classifier in
 * `src/utils.ts`) actually reads, built with the fields it consumes. The first five are the
 * original text/media shapes; the rest close the gap that let a release rename one of the
 * other branches and still pass this gate.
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
    {
        name: 'messageStubParameters',
        codec: 'WebMessageInfo',
        message: { messageStubParameters: ['Invalid message'] },
    },
    {
        name: 'locationMessage',
        message: { locationMessage: { degreesLatitude: -34.6, degreesLongitude: -58.4 } },
    },
    {
        name: 'videoMessage',
        message: { videoMessage: { mimetype: 'video/mp4', caption: 'video caption', gifPlayback: false, seconds: 12 } },
    },
    { name: 'stickerMessage', message: { stickerMessage: { mimetype: 'image/webp', isAnimated: false } } },
    {
        name: 'documentMessage',
        message: {
            documentMessage: {
                mimetype: 'application/pdf',
                fileName: 'report.pdf',
                caption: 'doc caption',
                pageCount: 3,
            },
        },
    },
    {
        name: 'documentWithCaptionMessage',
        message: {
            documentWithCaptionMessage: {
                message: {
                    documentMessage: { mimetype: 'application/pdf', fileName: 'report.pdf', caption: 'doc caption' },
                },
            },
        },
    },
    {
        name: 'orderMessage',
        message: {
            orderMessage: { orderId: 'order-1', itemCount: 2, orderTitle: 'title', message: 'order note', surface: 1 },
        },
    },
    { name: 'contactMessage', message: { contactMessage: { displayName: 'Robin Smith', vcard: 'BEGIN:VCARD' } } },
    {
        name: 'contactsArrayMessage',
        message: {
            contactsArrayMessage: {
                displayName: 'Team',
                contacts: [{ displayName: 'Robin Smith', vcard: 'BEGIN:VCARD' }],
            },
        },
    },
    {
        name: 'buttonsResponseMessage',
        message: { buttonsResponseMessage: { selectedButtonId: 'btn-1', selectedDisplayText: 'Yes', type: 1 } },
    },
    {
        name: 'listResponseMessage',
        message: {
            listResponseMessage: { title: 'Option A', singleSelectReply: { selectedRowId: 'row-1' }, listType: 1 },
        },
    },
    {
        name: 'liveLocationMessage',
        message: {
            liveLocationMessage: {
                degreesLatitude: -34.6,
                degreesLongitude: -58.4,
                accuracyInMeters: 10,
                caption: 'live',
            },
        },
    },
    {
        name: 'reactionMessage',
        message: { reactionMessage: { key: { remoteJid: '123@s.whatsapp.net', id: 'target-id' }, text: '👍' } },
    },
    {
        name: 'pollCreationMessage',
        message: {
            pollCreationMessage: {
                name: 'Accept terms?',
                options: [{ optionName: 'Yes' }, { optionName: 'No' }],
                selectableOptionsCount: 1,
            },
        },
    },
    {
        name: 'pollCreationMessageV2',
        message: {
            pollCreationMessageV2: {
                name: 'Accept terms?',
                options: [{ optionName: 'Yes' }, { optionName: 'No' }],
                selectableOptionsCount: 1,
            },
        },
    },
    {
        name: 'pollCreationMessageV3',
        message: {
            pollCreationMessageV3: {
                name: 'Accept terms?',
                options: [{ optionName: 'Yes' }, { optionName: 'No' }],
                selectableOptionsCount: 1,
            },
        },
    },
    {
        name: 'pollUpdates',
        codec: 'WebMessageInfo',
        message: {
            pollUpdates: [
                {
                    pollUpdateMessageKey: { id: 'poll-msg', remoteJid: '123@s.whatsapp.net', fromMe: false },
                    vote: { selectedOptions: [new Uint8Array([1, 2, 3])] },
                },
            ],
        },
    },
]

/** Proto types a case may be encoded with; `Message` is the default. */
const DEFAULT_CODEC = 'Message'

/**
 * The poll path the provider really executes: `messages.update` hands the stored poll
 * creation plus `update.pollUpdates` to `getAggregateVotesInPollMessage`. Both halves are
 * built through the real proto (as WhatsApp delivers them) and the real aggregation function
 * is called, so a schema or hashing change on either side shows up without a socket.
 *
 * `Maybe` is not on the ballot: `getAggregateVotesInPollMessage` reports votes it cannot
 * match to an option as `Unknown`, which the provider then surfaces as the poll body.
 * `meId` is not passed, exactly like the provider call, so a `fromMe` vote is not used.
 */
const POLL_QUESTION = 'Accept terms?'
const POLL_OPTIONS = ['Yes', 'No']
const POLL_VOTES = [
    ['Yes', '111@s.whatsapp.net'],
    ['Yes', '222@s.whatsapp.net'],
    ['No', '333@s.whatsapp.net'],
    ['Maybe', '444@s.whatsapp.net'],
]

/** Same digest baileys hashes an option name with (`sha256` of the raw UTF-8 bytes). */
const voteHash = (optionName) => createHash('sha256').update(optionName, 'utf8').digest()

const digestOf = (bytes) => createHash('sha256').update(Buffer.from(bytes)).digest('hex')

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
    const codecs = Object.fromEntries(
        [...new Set(ROUNDTRIP_CASES.map(({ codec }) => codec ?? DEFAULT_CODEC))].map((name) => [name, proto?.[name]])
    )
    const unusable = Object.entries(codecs).filter(
        ([, codec]) => typeof codec?.encode !== 'function' || typeof codec?.decode !== 'function'
    )
    if (unusable.length > 0) {
        return {
            available: false,
            error: `proto.${unusable.map(([name]) => name).join('/proto.')}.encode/decode is not callable`,
            cases: [],
        }
    }

    try {
        const cases = ROUNDTRIP_CASES.map(({ name, codec, message }) => {
            const { encode, decode } = codecs[codec ?? DEFAULT_CODEC]
            const encoded = encode(message).finish()
            const decoded = decode(encoded)
            return { name, byteLength: encoded.length, digest: digestOf(encoded), fields: flattenFields(decoded) }
        })
        return { available: true, error: null, cases }
    } catch (error) {
        return { available: false, error: `${error?.name}: ${error?.message}`, cases: [] }
    }
}

/**
 * Votes aggregated from a proto-built poll creation and proto-built poll updates, once per
 * creation revision the provider may have cached. Socket-free: only the exported function
 * and the schema are used.
 */
const buildPollAggregation = (baileys) => {
    const aggregate = baileys?.getAggregateVotesInPollMessage
    const { Message, WebMessageInfo } = baileys?.proto ?? {}
    if (
        typeof aggregate !== 'function' ||
        typeof Message?.encode !== 'function' ||
        typeof WebMessageInfo?.encode !== 'function'
    ) {
        return {
            available: false,
            error: 'getAggregateVotesInPollMessage or proto.Message/proto.WebMessageInfo encode/decode is not callable',
            cases: [],
        }
    }

    try {
        const updates = {
            pollUpdates: POLL_VOTES.map(([optionName, voter]) => ({
                pollUpdateMessageKey: { id: 'poll-msg', remoteJid: voter, fromMe: false },
                vote: { selectedOptions: [voteHash(optionName)] },
            })),
        }
        // Round-trip the updates too: the provider receives them already decoded from WhatsApp.
        const { pollUpdates } = WebMessageInfo.decode(WebMessageInfo.encode(updates).finish())

        const cases = ['pollCreationMessage', 'pollCreationMessageV3'].map((field) => {
            const creation = {
                [field]: {
                    name: POLL_QUESTION,
                    options: POLL_OPTIONS.map((optionName) => ({ optionName })),
                    selectableOptionsCount: 1,
                },
            }
            const message = Message.decode(Message.encode(creation).finish())
            const votes = aggregate({ message, pollUpdates })
            return { name: field, votes: votes.map(({ name, voters }) => ({ name, voters })) }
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
        pollAggregation: buildPollAggregation(baileys),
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
