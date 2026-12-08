/**
 * LAYER: Test fixture
 * Contains: BaileysContractStub
 * Rules: Re-exports the installed baileys release with one symbol missing and one value altered.
 * BigO: O(1) score:5
 * keywords: [BaileysContractStub, RedProof, RuntimeContract]
 * GOAL: Document, as a fixture, which baileys release shapes the contract gate detects.
 *
 * `export * from 'baileys'` cannot drop a single name, so the manifest is re-exported
 * explicitly and `isLidUser` is left out on purpose. `DisconnectReason.restartRequired`
 * is renumbered (real value: 515) so a release that keeps the name but changes the
 * status code is caught too. Every other export is the real one.
 *
 * Point the probe at it with `BAILEYS_CONTRACT_MODULE=<abs path to this file>`; that
 * run must fail, while the run against the real module must pass.
 */
import * as real from 'baileys'

export const makeWASocket = real.makeWASocket
export const useMultiFileAuthState = real.useMultiFileAuthState
export const proto = real.proto
export const makeCacheableSignalKeyStore = real.makeCacheableSignalKeyStore
export const getAggregateVotesInPollMessage = real.getAggregateVotesInPollMessage
export const Browsers = real.Browsers
export const downloadMediaMessage = real.downloadMediaMessage
export const fetchLatestBaileysVersion = real.fetchLatestBaileysVersion
export const fetchLatestWaWebVersion = real.fetchLatestWaWebVersion
export const isJidGroup = real.isJidGroup
export const isJidBroadcast = real.isJidBroadcast

// Deliberate break 1: a kept name with a changed runtime value.
export const DisconnectReason = { ...real.DisconnectReason, restartRequired: 999 }

export default real.default
