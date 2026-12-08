/**
 * LAYER: CI
 * Contains: decideVerdict
 * Rules: Pure decision; no I/O, no timers, no imports, never mutates its input.
 * BigO: O(1) score:5
 * keywords: [BaileysVerdict, Canary, ExitCodePolicy]
 * GOAL: Own the triage of the version-acceptance canary, separately from its live probes.
 *
 * `scripts/ci/baileys-handshake.mjs` can only reach a verdict by talking to WhatsApp, so the
 * policy it prints and exits with lives here instead and is exercised by
 * `scripts/tests/baileys-verdict.test.mjs`.
 *
 * Per arm, `outcome` is `qr` (handshake accepted), `405` (version rejected) or `other`
 * (any other close, timeout, error, or an arm that never ran).
 *
 *   exit 0 / accepted      at least one arm got a QR
 *   exit 1 / rejected      every arm was rejected with 405: the product alarm
 *   exit 2 / inconclusive  no arm reached a verdict: a canary problem, not a product one
 *
 * A 405 on one arm with no verdict from the other stays inconclusive on purpose: without a
 * live answer the canary cannot prove that nobody can connect.
 */

const OUTCOME_QR = 'qr'
const OUTCOME_VERSION_REJECTED = '405'

/**
 * @param {{ bundled?: { outcome?: string }, live?: { outcome?: string } }} [arms]
 * @returns {{ exit: number, verdict: 'accepted' | 'rejected' | 'inconclusive', why: string }}
 */
export const decideVerdict = (arms = {}) => {
    const bundled = arms?.bundled?.outcome
    const live = arms?.live?.outcome

    if (bundled === OUTCOME_QR || live === OUTCOME_QR) {
        return { exit: 0, verdict: 'accepted', why: 'WhatsApp accepted at least one candidate version' }
    }
    // A live lookup that never answered leaves that arm without a verdict, so the 405 of the
    // bundled arm alone is not enough to claim nobody can connect.
    if (bundled === OUTCOME_VERSION_REJECTED && live === OUTCOME_VERSION_REJECTED) {
        return { exit: 1, verdict: 'rejected', why: 'every candidate version was rejected with 405' }
    }
    return { exit: 2, verdict: 'inconclusive', why: 'no arm reached a verdict' }
}
