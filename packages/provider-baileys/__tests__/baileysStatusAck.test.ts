/**
 * LAYER: Infrastructure (tests)
 * Contains: baileysStatusAck — la versión instalada de Baileys confirma los stanzas `<status>`.
 * Rules: Sin red; lee el paquete instalado, no un mock.
 * BigO: O(n) sobre el archivo del socket score:5
 * keywords: [baileys, CB:status, ack, stream errored out, 2858]
 * GOAL: Sin el ack de `<status>` WhatsApp retiene los entrantes y corta el stream cada ~50 min con la
 * sesión `open` y sorda (WhiskeySockets/Baileys#2858, builberbot/builderbot-cloud#944). El handler
 * aparece en 7.0.1; `7.0.0-rc14` no lo tiene. Este test falla si se vuelve a una versión sin él.
 */
import { describe, expect, test } from '@jest/globals'
import { readFileSync } from 'fs'
import { dirname, join } from 'path'

describe('installed baileys', () => {
    test('acks top-level <status> stanzas (CB:status handler)', () => {
        const root = dirname(require.resolve('baileys/package.json'))
        const socket = readFileSync(join(root, 'lib/Socket/messages-recv.js'), 'utf8')

        expect(socket).toMatch(/ws\.on\(['"]CB:status['"]/)
    })
})
