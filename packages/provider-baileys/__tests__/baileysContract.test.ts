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
type RoundtripReport = { name: string; byteLength: number; fields: Record<string, unknown> }
type ContractReport = {
    module: string
    error?: string
    symbols: Record<string, ExportReport>
    defaultExport: ExportReport
    disconnectReason: Record<string, ReasonReport>
    protoRoundtrip: { available: boolean; error: string | null; cases: RoundtripReport[] }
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
 * The provider reads these paths off `proto.IMessage` and `WEB_MESSAGE_INFO` payloads,
 * so each case is encoded with baileys' own protobuf codec and decoded back: a renamed
 * or retyped field changes the flattened field map and fails here.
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
]

/**
 * `BAILEYS_CONTRACT_MODULE` is passed through on purpose: it is how the RED proof runs this
 * same suite against `fixtures/baileysContract.stub.mjs`. The default run probes `baileys`.
 */
const runProbe = (moduleSpecifier: string | undefined = process.env.BAILEYS_CONTRACT_MODULE): ContractReport => {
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

    for (const expected of EXPECTED_ROUNDTRIPS) {
        test(`roundtrips the ${expected.name} payload`, () => {
            const actual = report.protoRoundtrip.cases.find((entry) => entry.name === expected.name)
            expect(actual).toBeDefined()
            expect(actual?.byteLength).toBeGreaterThan(0)
            expect(actual?.fields).toEqual(expected.fields)
        })
    }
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
