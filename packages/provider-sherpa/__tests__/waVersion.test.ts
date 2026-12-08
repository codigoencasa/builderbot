import { beforeEach, describe, expect, jest, test } from '@jest/globals'
import { DEFAULT_CONNECTION_CONFIG } from 'whaileys'

import * as wrapper from '../src/sherpaWrapper'
import { BUNDLED_WA_VERSION, parseWaVersion, resolveWaVersion } from '../src/waVersion'

jest.mock('../src/sherpaWrapper', () => ({
    fetchLatestBaileysVersion: jest.fn(),
    fetchLatestWaWebVersion: jest.fn(),
}))

const whaileysLookup = jest.mocked(wrapper.fetchLatestBaileysVersion)
const waWebLookup = jest.mocked(wrapper.fetchLatestWaWebVersion)

const formatVersion = (version: readonly number[]): string => `[${version.join(',')}]`

/** Component-wise comparison of [major, minor, build]; negative when `left` is older. */
const compareVersion = (left: readonly number[], right: readonly number[]): number => {
    for (let index = 0; index < Math.max(left.length, right.length); index++) {
        const difference = (left[index] ?? 0) - (right[index] ?? 0)
        if (difference !== 0) return difference
    }
    return 0
}

describe('#BUNDLED_WA_VERSION', () => {
    test('pins the WA Web version validated against WhatsApp via baileys 7.0.2', () => {
        // Source of truth: baileys 7.0.2 (DEFAULT_CONNECTION_CONFIG.version), validated against
        // live WhatsApp. whaileys 6.3.8 ships [2,3000,1028340218], which WhatsApp rejects with
        // 405, so whaileys' own constant must never become this snapshot.
        expect(BUNDLED_WA_VERSION).toEqual([2, 3000, 1056491763])
    })

    test('stays newer than the version whaileys 6.3.8 ships (2.3000.1028340218, rejected with 405)', () => {
        const shippedByWhaileys = [...DEFAULT_CONNECTION_CONFIG.version]
        // whaileys 6.3.8 ships this value itself and this package documents it as rejected with
        // 405, so the snapshot must never follow whaileys' constant.
        expect(formatVersion(shippedByWhaileys)).toBe('[2,3000,1028340218]')
        expect(compareVersion(BUNDLED_WA_VERSION, shippedByWhaileys)).toBeGreaterThan(0)
    })
})

describe('#parseWaVersion', () => {
    const valid: [string, unknown][] = [
        ['array', [2, 3000, 1054953954]],
        ['dotted text', '2.3000.1054953954'],
        ['wppconnect text with -alpha', '2.3000.1054953954-alpha'],
        ['comma separated (env style)', '2,3000,1054953954'],
        ['array literal text', '[2, 3000, 1054953954]'],
        ['surrounding spaces', '  2.3000.1054953954  '],
    ]
    for (const [name, input] of valid) {
        test(`parses ${name}`, () => {
            expect(parseWaVersion(input)).toEqual([2, 3000, 1054953954])
        })
    }

    const invalid: [string, unknown][] = [
        ['undefined', undefined],
        ['empty text', ''],
        ['two parts', '2.3000'],
        ['four parts', '2.3000.1054953954.1'],
        ['non numeric', 'latest'],
        ['array with text', [2, 3000, 'x']],
        ['negative', [2, 3000, -1]],
        ['number', 1054953954],
    ]
    for (const [name, input] of invalid) {
        test(`rejects ${name}`, () => {
            expect(parseWaVersion(input)).toBeUndefined()
        })
    }
})

describe('#resolveWaVersion', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        whaileysLookup.mockResolvedValue({ version: [2, 3000, 1043857760], isLatest: true })
        waWebLookup.mockResolvedValue({ version: [2, 3000, 1055185710], isLatest: true })
    })

    test('uses the manual version without any network lookup', async () => {
        const result = await resolveWaVersion({ manual: [2, 3000, 1054953954] })
        expect(result).toEqual({ version: [2, 3000, 1054953954], source: 'manual' })
        expect(whaileysLookup).not.toHaveBeenCalled()
        expect(waWebLookup).not.toHaveBeenCalled()
    })

    test('prefers the whaileys-recommended version by default', async () => {
        const result = await resolveWaVersion()
        expect(result).toEqual({ version: [2, 3000, 1043857760], source: 'whaileys' })
        expect(waWebLookup).not.toHaveBeenCalled()
    })

    test('passes the timeout to the HTTP lookups', async () => {
        await resolveWaVersion({ preferLive: true, timeoutMs: 1234 })
        expect(waWebLookup).toHaveBeenCalledWith({ timeout: 1234 })
    })

    test('falls back to WhatsApp Web when the whaileys lookup reports an error', async () => {
        // whaileys never throws: it returns the bundled version with `error` set
        whaileysLookup.mockResolvedValue({ version: [2, 3000, 1], isLatest: false, error: new Error('offline') })
        const result = await resolveWaVersion()
        expect(result).toEqual({ version: [2, 3000, 1055185710], source: 'wa-web' })
    })

    test('falls back to WhatsApp Web when the whaileys lookup throws', async () => {
        whaileysLookup.mockRejectedValue(new Error('boom'))
        const result = await resolveWaVersion()
        expect(result.source).toBe('wa-web')
    })

    test('falls back to the bundled version when every lookup fails', async () => {
        whaileysLookup.mockResolvedValue({ version: [2, 3000, 1], isLatest: false, error: new Error('offline') })
        waWebLookup.mockResolvedValue({ version: [2, 3000, 1], isLatest: false, error: { message: 'no revision' } })
        const result = await resolveWaVersion()
        expect(result).toEqual({ version: BUNDLED_WA_VERSION, source: 'bundled' })
    })

    test('a hanging lookup is cut by the timeout', async () => {
        whaileysLookup.mockImplementation(() => new Promise(() => {}))
        const result = await resolveWaVersion({ timeoutMs: 20 })
        expect(result.source).toBe('wa-web')
    })

    test('after a 405 the manual version is skipped and WhatsApp Web goes first', async () => {
        const result = await resolveWaVersion({ manual: [2, 3000, 1035824857], preferLive: true })
        expect(result).toEqual({ version: [2, 3000, 1055185710], source: 'wa-web' })
        expect(whaileysLookup).not.toHaveBeenCalled()
    })
})
