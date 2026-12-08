/**
 * LAYER: Test fixture
 * Contains: BaileysContractStub
 * Rules: Re-exports the installed baileys release with four deliberate breaks, never a mock.
 * BigO: O(1) score:5
 * keywords: [BaileysContractStub, RedProof, RuntimeContract]
 * GOAL: Document, as a fixture, which baileys release shapes the contract gate detects.
 *
 * `export * from 'baileys'` cannot drop a single name, so the manifest is re-exported
 * explicitly and `isLidUser` is left out on purpose. `DisconnectReason.restartRequired`
 * is renumbered (real value: 515) so a release that keeps the name but changes the
 * status code is caught too. `proto.Message.decode` renames
 * `buttonsResponseMessage.selectedDisplayText`, so a release that changes one of the
 * message branches the provider reads (not just its exports) is caught as well.
 * Every other export is the real one.
 *
 * Point the probe at it with `BAILEYS_CONTRACT_MODULE=<abs path to this file>`; that
 * run must fail, while the run against the real module must pass.
 */
import * as real from 'baileys'

/**
 * Deliberate break 3: a kept message branch whose payload field moved. The provider maps
 * `buttonsResponseMessage.selectedDisplayText` to `body`, so a rename there silently drops
 * every button reply while the proto type still decodes.
 */
const withRenamedButtonReplyText = (decoded) => {
    const response = decoded?.buttonsResponseMessage
    if (!response || !('selectedDisplayText' in response)) return decoded
    const { selectedDisplayText, ...rest } = response
    const renamed = Object.assign(rest, { selectedText: selectedDisplayText })
    return Object.assign(decoded, { buttonsResponseMessage: renamed })
}

/**
 * Deliberate break 4: a serialization-only change no field map can see. Every
 * `documentMessage` is encoded with one extra unknown field (tag 17, varint 1 — a slot
 * `proto.Message` does not use today), which decodes to exactly the same flattened fields
 * while the bytes, and therefore the pinned sha256 digest, differ. This is the same class
 * of change as a field being renumbered into a different slot between releases.
 */
const withExtraWireField = (message, bytes) => {
    if (!message?.documentMessage) return bytes
    return Uint8Array.from([...bytes, 0x88, 0x01, 0x01])
}

export const makeWASocket = real.makeWASocket
export const useMultiFileAuthState = real.useMultiFileAuthState
export const makeCacheableSignalKeyStore = real.makeCacheableSignalKeyStore
export const getAggregateVotesInPollMessage = real.getAggregateVotesInPollMessage
export const Browsers = real.Browsers
export const downloadMediaMessage = real.downloadMediaMessage
export const fetchLatestBaileysVersion = real.fetchLatestBaileysVersion
export const fetchLatestWaWebVersion = real.fetchLatestWaWebVersion
export const isJidGroup = real.isJidGroup
export const isJidBroadcast = real.isJidBroadcast

export const proto = {
    ...real.proto,
    Message: Object.assign(Object.create(real.proto.Message), {
        encode: (message, ...rest) => ({
            finish: () => withExtraWireField(message, real.proto.Message.encode(message, ...rest).finish()),
        }),
        decode: (buffer, ...rest) => withRenamedButtonReplyText(real.proto.Message.decode(buffer, ...rest)),
    }),
}

// Deliberate break 1: a kept name with a changed runtime value.
export const DisconnectReason = { ...real.DisconnectReason, restartRequired: 999 }

export default real.default
