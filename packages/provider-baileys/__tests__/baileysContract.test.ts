/**
 * LAYER: Infrastructure
 * Contains: BaileysRuntimeContractTests
 * Rules: Runs the real baileys release in a child process and asserts the consumed surface.
 * BigO: O(1) score:5
 * keywords: [BaileysRuntimeContractTests, ExportManifest, ProtoRoundtrip]
 * GOAL: Fail when a baileys release keeps export names/types but changes runtime values or payload shape.
 */
import { beforeAll, describe, expect, test } from '@jest/globals'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

/**
 * Every other provider-baileys suite mocks `baileys` wholesale, so those suites stay green
 * when a release keeps names and types but changes what the values *are*. This suite is the
 * gate: it loads the installed release (never a mock) through an ESM child process and
 * compares the runtime surface against expectations written out by hand below.
 */
const packageDir = path.resolve(__dirname, '..')
const probePath = path.join(__dirname, 'fixtures', 'baileysContract.probe.mjs')

type ExportReport = { present: boolean; type: string }
type ReasonReport = ExportReport & { value: unknown }
type RoundtripReport = { name: string; byteLength: number; digest: string; fields: Record<string, unknown> }
type VoteAggregationReport = { name: string; votes: { name: string; voters: string[] }[] }
type ContractReport = {
    module: string
    error?: string
    symbols: Record<string, ExportReport>
    defaultExport: ExportReport
    disconnectReason: Record<string, ReasonReport>
    protoRoundtrip: { available: boolean; error: string | null; cases: RoundtripReport[] }
    pollAggregation: { available: boolean; error: string | null; cases: VoteAggregationReport[] }
}

/** Value exports the provider imports from `baileys` (src/baileyWrapper.ts). */
const EXPECTED_SYMBOLS: Record<string, string> = {
    makeWASocket: 'function',
    useMultiFileAuthState: 'function',
    DisconnectReason: 'object',
    proto: 'object',
    makeCacheableSignalKeyStore: 'function',
    getAggregateVotesInPollMessage: 'function',
    Browsers: 'object',
    downloadMediaMessage: 'function',
    fetchLatestBaileysVersion: 'function',
    fetchLatestWaWebVersion: 'function',
    isJidGroup: 'function',
    isJidBroadcast: 'function',
    isLidUser: 'function',
}

/**
 * The exact status codes src/bailey.ts branches on: `loggedOut` and `connectionReplaced`
 * are handled inline, the rest form the reconnectable allow-list of `shouldReconnect`.
 * A renumbered member silently changes reconnect behaviour, so the value is pinned.
 */
const EXPECTED_DISCONNECT_REASON: Record<string, number> = {
    loggedOut: 401,
    connectionReplaced: 440,
    connectionClosed: 428,
    connectionLost: 408,
    timedOut: 408,
    badSession: 500,
    restartRequired: 515,
}

/**
 * The provider reads these paths off `proto.IMessage` and `proto.IWebMessageInfo` payloads,
 * so each case is encoded with baileys' own protobuf codec and decoded back: a renamed
 * or retyped field changes the flattened field map and fails here.
 *
 * One entry per inbound shape `src/bailey.ts` (and the `baileyContentType` classifier it
 * calls) actually reads, built with the fields it consumes — not with a full WA payload.
 * The first five are the original text/media shapes; the rest cover the branches that had
 * no coverage at all: stub parameters, location, video, sticker, document (plain and wrapped),
 * order, contact cards, button/list replies, the classifier's live-location and reaction keys,
 * and the whole poll family including the `pollUpdates` that `messages.update` aggregates
 * through `getAggregateVotesInPollMessage`.
 *
 * What this gate still cannot see, by construction: `key.remoteJidAlt`, `key.participantAlt`,
 * `key.remoteJidUsername`, `key.participantUsername`, `key.senderPn` and `key.participantPn`
 * are TypeScript-only extensions that `decode-wa-message` adds after decoding — they are not
 * proto fields, so `proto.MessageKey` drops them on encode and no roundtrip can cover them
 * — and every event payload (`connection.update`, `messages.upsert`, `messages.update`,
 * `call`) is shaped by baileys' runtime code, not by the schema. Only the live smoke in #1323
 * (`packages/provider-baileys/scripts/live-smoke.cjs`) exercises those against a real device.
 * The one runtime path that IS covered without a socket is poll aggregation: the probe calls
 * the real `getAggregateVotesInPollMessage` with proto-built fixtures (see EXPECTED_POLL_VOTES).
 */
const EXPECTED_ROUNDTRIPS: { name: string; fields: Record<string, unknown> }[] = [
    { name: 'conversation', fields: { conversation: 'plain text' } },
    { name: 'extendedTextMessage', fields: { 'extendedTextMessage.text': 'quoted text' } },
    { name: 'ephemeralMessage', fields: { 'ephemeralMessage.message.extendedTextMessage.text': 'ephemeral text' } },
    {
        name: 'imageMessage',
        fields: { 'imageMessage.mimetype': 'image/jpeg', 'imageMessage.caption': 'photo caption' },
    },
    {
        name: 'audioMessage',
        fields: { 'audioMessage.mimetype': 'audio/ogg; codecs=opus', 'audioMessage.ptt': true },
    },
    // `messages.upsert` skips an upsert whose first stub parameter mentions a plaintext-absent,
    // missing-session, Bad-MAC or invalid payload, and `fallBackAction` receives the raw message.
    {
        name: 'messageStubParameters',
        fields: { 'messageStubParameters[0]': 'Invalid message' },
    },
    // Retyped to `_event_location_` only when both coordinates are numbers.
    {
        name: 'locationMessage',
        fields: {
            'locationMessage.degreesLatitude': -34.6,
            'locationMessage.degreesLongitude': -58.4,
        },
    },
    // Retyped to `_event_media_`; mimetype is also what `saveFile` maps to an extension.
    {
        name: 'videoMessage',
        fields: {
            'videoMessage.mimetype': 'video/mp4',
            'videoMessage.caption': 'video caption',
            'videoMessage.seconds': 12,
            'videoMessage.gifPlayback': false,
        },
    },
    {
        name: 'stickerMessage',
        fields: { 'stickerMessage.mimetype': 'image/webp', 'stickerMessage.isAnimated': false },
    },
    {
        name: 'documentMessage',
        fields: {
            'documentMessage.mimetype': 'application/pdf',
            'documentMessage.fileName': 'report.pdf',
            'documentMessage.caption': 'doc caption',
            'documentMessage.pageCount': 3,
        },
    },
    // A document sent with a caption arrives wrapped; `getMimeType` reads through the wrapper.
    {
        name: 'documentWithCaptionMessage',
        fields: {
            'documentWithCaptionMessage.message.documentMessage.mimetype': 'application/pdf',
            'documentWithCaptionMessage.message.documentMessage.fileName': 'report.pdf',
            'documentWithCaptionMessage.message.documentMessage.caption': 'doc caption',
        },
    },
    {
        name: 'orderMessage',
        fields: {
            'orderMessage.orderId': 'order-1',
            'orderMessage.itemCount': 2,
            'orderMessage.orderTitle': 'title',
            'orderMessage.message': 'order note',
            'orderMessage.surface': 1,
        },
    },
    // A single contact card and the multi-card variant the provider classifies the same way.
    {
        name: 'contactMessage',
        fields: { 'contactMessage.displayName': 'Robin Smith', 'contactMessage.vcard': 'BEGIN:VCARD' },
    },
    {
        name: 'contactsArrayMessage',
        fields: {
            'contactsArrayMessage.displayName': 'Team',
            'contactsArrayMessage.contacts[0].displayName': 'Robin Smith',
            'contactsArrayMessage.contacts[0].vcard': 'BEGIN:VCARD',
        },
    },
    // The reply text becomes `body` for both interactive replies.
    {
        name: 'buttonsResponseMessage',
        fields: {
            'buttonsResponseMessage.selectedButtonId': 'btn-1',
            'buttonsResponseMessage.selectedDisplayText': 'Yes',
            'buttonsResponseMessage.type': 1,
        },
    },
    {
        name: 'listResponseMessage',
        fields: {
            'listResponseMessage.title': 'Option A',
            'listResponseMessage.listType': 1,
            'listResponseMessage.singleSelectReply.selectedRowId': 'row-1',
        },
    },
    // Read by `baileyContentType` only (presence plus coordinates), never by the body mapping.
    {
        name: 'liveLocationMessage',
        fields: {
            'liveLocationMessage.degreesLatitude': -34.6,
            'liveLocationMessage.degreesLongitude': -58.4,
            'liveLocationMessage.accuracyInMeters': 10,
            'liveLocationMessage.caption': 'live',
        },
    },
    {
        name: 'reactionMessage',
        fields: {
            'reactionMessage.key.remoteJid': '123@s.whatsapp.net',
            'reactionMessage.key.id': 'target-id',
            'reactionMessage.text': '👍',
        },
    },
    // The three poll creation revisions `getAggregateVotesInPollMessage` reads options from.
    {
        name: 'pollCreationMessage',
        fields: {
            'pollCreationMessage.name': 'Accept terms?',
            'pollCreationMessage.options[0].optionName': 'Yes',
            'pollCreationMessage.options[1].optionName': 'No',
            'pollCreationMessage.selectableOptionsCount': 1,
        },
    },
    {
        name: 'pollCreationMessageV2',
        fields: {
            'pollCreationMessageV2.name': 'Accept terms?',
            'pollCreationMessageV2.options[0].optionName': 'Yes',
            'pollCreationMessageV2.options[1].optionName': 'No',
            'pollCreationMessageV2.selectableOptionsCount': 1,
        },
    },
    {
        name: 'pollCreationMessageV3',
        fields: {
            'pollCreationMessageV3.name': 'Accept terms?',
            'pollCreationMessageV3.options[0].optionName': 'Yes',
            'pollCreationMessageV3.options[1].optionName': 'No',
            'pollCreationMessageV3.selectableOptionsCount': 1,
        },
    },
    // `messages.update` aggregates `update.pollUpdates`; only the encrypted option hashes and
    // the voter key are read. This lives on `IWebMessageInfo`, not on `IMessage`.
    {
        name: 'pollUpdates',
        fields: {
            'pollUpdates[0].pollUpdateMessageKey.id': 'poll-msg',
            'pollUpdates[0].pollUpdateMessageKey.remoteJid': '123@s.whatsapp.net',
            'pollUpdates[0].pollUpdateMessageKey.fromMe': false,
            'pollUpdates[0].vote.selectedOptions[0]': '<bytes:3>',
        },
    },
]

/**
 * sha256 of the exact bytes `encode(...).finish()` produced on the pinned baileys 7.1.1
 * install, recorded from the real module (never from the stub).
 *
 * Field-map equality alone misses a schema change that only alters serialization — a
 * renumbered field, a changed wire type or default, the `pollResultSnapshotMessageV3`
 * 114 -> 115 class of edit — because the decoded object still looks the same. These digests
 * are deliberately brittle: they exist to make such a release fail loudly for every message
 * shape the provider consumes, and they must be re-recorded (with the release bump reviewed)
 * rather than "fixed" to whatever the new module reports.
 */
const EXPECTED_DIGESTS: Record<string, string> = {
    conversation: '4f90237b26a558d412a5814924b5f3eb8a0d987b5f4d0e9d5bdf98d7eade5bb4',
    extendedTextMessage: 'eb8e922cdf371f46d0f587c21ec62b8149ea2eae7f08932be634487c9071f7de',
    ephemeralMessage: 'f853d724b36bb5f9dea12bdcf67adf8286e5c5c00b3c8c1b1d64a13b64f8bb84',
    imageMessage: '1cf4ca7cdb2b92592a826abbb091d5bd4ca9b0c647a91f9b2fe70683794960fc',
    audioMessage: '5fce6932e4b49886241c216c2105ca1bc53ab11f22b9a603018a9ab475129a0b',
    messageStubParameters: '6ef1e109a584c7491cd4ac2356e857c384acc0d4a8f3a767403e3da639ef8a81',
    locationMessage: '115462b73e292e6adf8c28191340a72813d527819a5c1b29dcd411338c08a06c',
    videoMessage: '323c73eff72d0a6728f4ff60f9c6bb3d25a74068bddc79e1f89f171270f697ef',
    stickerMessage: '6accd28b0995460097b87e54a54e002b5d4406fc03cd82a1aa8155c3c2628ec3',
    documentMessage: 'da587d128deb31bc87dd78bbdfe99f64ca3207618d14bfb375b29fc25ea29b1e',
    documentWithCaptionMessage: 'd831e7d2b2e1ed4759d7a519cdb11a2f08da5f77fda7575c5b3781b5305e444f',
    orderMessage: 'f05f815a1b9ad5f10e6564b3d07f740147bb5c40651609838a180b9af876e438',
    contactMessage: '6d761cb5f1d7b6a03abf9b387a1c04ac41f006ba74fadd5852df6ea630ff1bb9',
    contactsArrayMessage: '7e94c907869b9cdc0179f143184470c15b2f4fece44cb23274913a07d51a10f6',
    buttonsResponseMessage: '7218c2ac3c5eb9c400da5347d6f08fe8c0c999441ac438dc270fa772bba22743',
    listResponseMessage: 'cd5191a8d022d53a247588fc424aec0eb3bd32f193ea95c7178d582a604d4b1a',
    liveLocationMessage: '5e83ba7633ceab30f99d8bbd44b837af47c6bc92f55e20f37920c8663602044a',
    reactionMessage: '9ae126f86268cc80ef91f279b9c06e188a2816ce0907b40613126ab575608cff',
    pollCreationMessage: '9cfdf1d413b4e14bb9af83511dcfd969e21102486933984f7ed3d4eacc3615c5',
    pollCreationMessageV2: 'cb08c02137b4fe124af61f1e09f572e5c2325120ff45f8e96fc19759bcf28cf6',
    pollCreationMessageV3: '1f323f62e1909a5c0d43c87ec86776a4fa9ed3bf5eede26d1361dc13ebd321bf',
    pollUpdates: 'c4c046bee8069b293bdc95187ebff438e28bcd5efa167ba9df2d172a090f940e',
}

/**
 * Votes the real `getAggregateVotesInPollMessage` returns for the probe's proto-built poll
 * fixture: two voters on `Yes`, one on `No`, and one hash that matches no option (reported
 * as `Unknown`, which the provider surfaces as the poll `body` when it is the only voter).
 * Evaluated once per poll creation revision the provider may have cached.
 */
const EXPECTED_POLL_VOTES: VoteAggregationReport[] = [
    {
        name: 'pollCreationMessage',
        votes: [
            { name: 'Yes', voters: ['111@s.whatsapp.net', '222@s.whatsapp.net'] },
            { name: 'No', voters: ['333@s.whatsapp.net'] },
            { name: 'Unknown', voters: ['444@s.whatsapp.net'] },
        ],
    },
    {
        name: 'pollCreationMessageV3',
        votes: [
            { name: 'Yes', voters: ['111@s.whatsapp.net', '222@s.whatsapp.net'] },
            { name: 'No', voters: ['333@s.whatsapp.net'] },
            { name: 'Unknown', voters: ['444@s.whatsapp.net'] },
        ],
    },
]

/**
 * `BAILEYS_CONTRACT_MODULE` is passed through on purpose: it is how the RED proof runs this
 * same suite against `fixtures/baileysContract.stub.mjs`. The default run probes `baileys`.
 */ const runProbe = (moduleSpecifier: string | undefined = process.env.BAILEYS_CONTRACT_MODULE): ContractReport => {
    const env = { ...process.env }
    if (moduleSpecifier) {
        env.BAILEYS_CONTRACT_MODULE = moduleSpecifier
    } else {
        delete env.BAILEYS_CONTRACT_MODULE
    }

    try {
        const stdout = execFileSync(process.execPath, [probePath], { cwd: packageDir, encoding: 'utf8', env })
        return JSON.parse(stdout) as ContractReport
    } catch (error) {
        const failure = error as { message: string; stdout?: string; stderr?: string }
        throw new Error(
            `contract probe failed: ${failure.message}\n${failure.stdout ?? ''}${failure.stderr ?? ''}`.trim()
        )
    }
}

describe('#baileysRuntimeContract', () => {
    let report: ContractReport

    beforeAll(() => {
        report = runProbe()
    })

    test('loads the installed baileys release without a mock', () => {
        expect(report.error).toBeUndefined()
        expect(report.module).toBe(process.env.BAILEYS_CONTRACT_MODULE || 'baileys')
    })

    test('reports exactly the consumed export manifest', () => {
        expect(Object.keys(report.symbols).sort()).toEqual(Object.keys(EXPECTED_SYMBOLS).sort())
    })

    for (const [symbol, expectedType] of Object.entries(EXPECTED_SYMBOLS)) {
        test(`exports ${symbol} as ${expectedType}`, () => {
            expect(report.symbols[symbol]).toEqual({ present: true, type: expectedType })
        })
    }

    test('exposes a callable default export', () => {
        expect(report.defaultExport).toEqual({ present: true, type: 'function' })
    })

    test('reports exactly the disconnect reasons the provider branches on', () => {
        expect(Object.keys(report.disconnectReason).sort()).toEqual(Object.keys(EXPECTED_DISCONNECT_REASON).sort())
    })

    for (const [reason, expectedCode] of Object.entries(EXPECTED_DISCONNECT_REASON)) {
        test(`keeps DisconnectReason.${reason} at ${expectedCode}`, () => {
            expect(report.disconnectReason[reason]).toEqual({ present: true, type: 'number', value: expectedCode })
        })
    }

    test('encodes and decodes the consumed message shapes with proto.Message', () => {
        expect(report.protoRoundtrip.available).toBe(true)
        expect(report.protoRoundtrip.error).toBeNull()
        expect(report.protoRoundtrip.cases.map((entry) => entry.name)).toEqual(
            EXPECTED_ROUNDTRIPS.map((entry) => entry.name)
        )
    })

    test('pins a recorded digest for every roundtrip case', () => {
        expect(Object.keys(EXPECTED_DIGESTS).sort()).toEqual(EXPECTED_ROUNDTRIPS.map((entry) => entry.name).sort())
    })

    for (const expected of EXPECTED_ROUNDTRIPS) {
        test(`roundtrips the ${expected.name} payload`, () => {
            const actual = report.protoRoundtrip.cases.find((entry) => entry.name === expected.name)
            expect(actual).toBeDefined()
            expect(actual?.byteLength).toBeGreaterThan(0)
            expect(actual?.fields).toEqual(expected.fields)
            expect(actual?.digest).toBe(EXPECTED_DIGESTS[expected.name])
        })
    }

    test('aggregates poll votes with the real getAggregateVotesInPollMessage', () => {
        expect(report.pollAggregation.available).toBe(true)
        expect(report.pollAggregation.error).toBeNull()
        expect(report.pollAggregation.cases).toEqual(EXPECTED_POLL_VOTES)
    })
})

/**
 * This floor check is dependency-specific: `engines.node` is what npm installs on, and a
 * consumed baileys release that already requires a higher Node than this package advertises
 * would break installs. The workspace-wide rule (every manifest, lower-bound only) lives in
 * `scripts/tests/node-floor.test.mjs`, so it is not restated here.
 */
const readEnginesNode = (manifestPath: string): string => {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { engines?: { node?: string } }
    const range = manifest.engines?.node

    if (!range) {
        throw new Error(`${manifestPath} declares no engines.node range to compare`)
    }

    return range
}

type Bound = [number, number, number]

/** `^20.3.0` -> 20.3.0, `>=21.0.0` -> 21.0.0, `>=18` -> 18.0.0: the clause's own numeric lower bound. */
const parseLowerBound = (clause: string): Bound => {
    const match = clause.match(/(\d+)(?:\.(\d+))?(?:\.(\d+))?/)

    if (!match) {
        throw new Error(`engines.node clause "${clause}" carries no numeric lower bound`)
    }

    return [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)]
}

const compareBounds = (left: Bound, right: Bound): number => {
    for (let index = 0; index < 3; index += 1) {
        if (left[index] !== right[index]) {
            return left[index] - right[index]
        }
    }

    return 0
}

/** The lowest version an `||`-joined range still admits. */
const lowestFloor = (range: string): Bound =>
    range
        .split('||')
        .map((clause) => clause.trim())
        .filter(Boolean)
        .map(parseLowerBound)
        .reduce((lowest, bound) => (compareBounds(bound, lowest) < 0 ? bound : lowest))

const providerManifestPath = path.join(packageDir, 'package.json')
const providerNodeRange = readEnginesNode(providerManifestPath)

describe('#baileysNodeFloorContract', () => {
    test('never declares a node floor lower than the installed baileys release', () => {
        const baileysManifestPath = createRequire(providerManifestPath).resolve('baileys/package.json')
        const baileysNodeRange = readEnginesNode(baileysManifestPath)
        const providerFloor = lowestFloor(providerNodeRange)
        const baileysFloor = lowestFloor(baileysNodeRange)
        const providerAtLeastBaileys = compareBounds(providerFloor, baileysFloor) >= 0

        expect({
            providerNodeRange,
            providerFloor: providerFloor.join('.'),
            baileysNodeRange,
            baileysFloor: baileysFloor.join('.'),
            providerAtLeastBaileys,
        }).toEqual({
            providerNodeRange,
            providerFloor: providerFloor.join('.'),
            baileysNodeRange,
            baileysFloor: baileysFloor.join('.'),
            providerAtLeastBaileys: true,
        })
    })
})
