/**
 * LAYER: Test
 * Contains: BaileysVerdictTests
 * Rules: Pins the exit-code policy of the version-acceptance canary as pure decisions.
 * BigO: O(1) score:5
 * keywords: [BaileysVerdictTests, Canary, ExitCodePolicy]
 * GOAL: Keep the triage semantics agreed with the maintainer from regressing silently.
 *
 * `scripts/ci/baileys-handshake.mjs` can only be validated against live WhatsApp, so its
 * decisions live in `scripts/ci/baileys-verdict.mjs` and are exercised here instead:
 *   0  at least one arm got a QR (accepted)
 *   1  every arm was rejected with 405 (rejected: the product alarm)
 *   2  no arm reached a verdict (inconclusive: a canary problem)
 *
 * An "arm" is one shape of `{ outcome }` the script tracks, where `outcome` is `qr`, `405`,
 * or `other` (any other close, timeout, error or an arm that never ran).
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { decideVerdict } from '../ci/baileys-verdict.mjs'

const arm = (outcome, extra = {}) => ({ version: '2.3000.1035194821', outcome, status: null, ...extra })

/** The three verdicts the workflow greps for, with the exact text the canary prints. */
const ACCEPTED = { exit: 0, verdict: 'accepted', why: 'WhatsApp accepted at least one candidate version' }
const REJECTED = { exit: 1, verdict: 'rejected', why: 'every candidate version was rejected with 405' }
const INCONCLUSIVE = { exit: 2, verdict: 'inconclusive', why: 'no arm reached a verdict' }

test('both arms get a QR: accepted', () => {
    assert.deepEqual(decideVerdict({ bundled: arm('qr'), live: arm('qr') }), ACCEPTED)
})

test('bundled is rejected with 405 but the live version gets a QR: accepted', () => {
    assert.deepEqual(decideVerdict({ bundled: arm('405', { status: 405 }), live: arm('qr') }), ACCEPTED)
})

test('the live lookup fails and the bundled version gets a QR: accepted', () => {
    const live = { source: null, version: null, outcome: 'other', status: null }
    assert.deepEqual(decideVerdict({ bundled: arm('qr'), live }), ACCEPTED)
})

test('both arms are rejected with 405: rejected, the product alarm', () => {
    const bothRejected = { bundled: arm('405', { status: 405 }), live: arm('405', { status: 405 }) }
    assert.deepEqual(decideVerdict(bothRejected), REJECTED)
})

test('the live lookup fails and the bundled arm is rejected: inconclusive, not a product alarm', () => {
    const live = { source: null, version: null, outcome: 'other', status: null }
    assert.deepEqual(decideVerdict({ bundled: arm('405', { status: 405 }), live }), INCONCLUSIVE)
})

test('an arm closed for another reason with no verdict anywhere: inconclusive', () => {
    assert.deepEqual(decideVerdict({ bundled: arm('other', { status: 500 }), live: arm('other') }), INCONCLUSIVE)
})

test('an arm that never ran (the default state) never counts as a verdict', () => {
    const never = { version: null, outcome: 'other', status: null }
    assert.deepEqual(decideVerdict({ bundled: never, live: never }), INCONCLUSIVE)
    assert.deepEqual(decideVerdict({ bundled: arm('405', { status: 405 }), live: never }), INCONCLUSIVE)
    assert.deepEqual(decideVerdict({ bundled: never, live: arm('405', { status: 405 }) }), INCONCLUSIVE)
})

test('a missing or malformed arm is treated as no verdict, never as a rejection', () => {
    assert.deepEqual(decideVerdict({}), INCONCLUSIVE)
    assert.deepEqual(decideVerdict({ bundled: undefined, live: null }), INCONCLUSIVE)
    assert.deepEqual(decideVerdict(), INCONCLUSIVE)
})

test('only the reported outcome decides, never the numeric status code', () => {
    // `other` with status 405 means the socket closed for another reason: the script did
    // not classify it as a version rejection, so it cannot trip the product alarm.
    assert.deepEqual(
        decideVerdict({ bundled: arm('other', { status: 405 }), live: arm('other', { status: 405 }) }),
        INCONCLUSIVE
    )
    // A `qr` arm wins even when the other arm already settled as rejected.
    assert.deepEqual(decideVerdict({ bundled: arm('other'), live: arm('qr') }), ACCEPTED)
})

test('the verdict never maps to an exit code outside 0, 1, 2', () => {
    const outcomes = ['qr', '405', 'other']
    const seen = new Set()
    for (const bundled of outcomes) {
        for (const live of outcomes) {
            const decision = decideVerdict({ bundled: arm(bundled), live: arm(live) })
            seen.add(decision.exit)
            assert.equal(decision.verdict, [ACCEPTED, REJECTED, INCONCLUSIVE][decision.exit].verdict)
        }
    }
    assert.deepEqual([...seen].sort(), [0, 1, 2])
})
