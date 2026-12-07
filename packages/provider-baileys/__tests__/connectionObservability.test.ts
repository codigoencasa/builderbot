/**
 * LAYER: Infrastructure (tests)
 * Contains: connectionObservability — la línea de cierre de conexión y el stream que la hace observable.
 * Rules: Spec junto a su módulo fuente; sin red, sin base de datos, sin archivos.
 * BigO: O(1) score:5
 * keywords: [connectionObservability, buildConnectionCloseLine, createTeeStream, lastDisconnect, streamError]
 * GOAL: Un cierre de conexión deja una línea con su causa en el stream observable, no solo en un archivo.
 */
import { describe, expect, test } from '@jest/globals'
import { Writable } from 'stream'

import { buildConnectionCloseLine, createTeeStream, streamErrorOf } from '../src/connectionObservability'

const collect = (): { stream: Writable; text: () => string } => {
    const chunks: string[] = []
    const stream = new Writable({
        write(chunk, _encoding, callback) {
            chunks.push(String(chunk))
            callback()
        },
    })
    return { stream, text: () => chunks.join('') }
}

describe('connectionObservability', () => {
    describe('buildConnectionCloseLine', () => {
        test('names the status code and the reason of the close', () => {
            const line = buildConnectionCloseLine({ statusCode: 428, reason: 'Stream Errored (restart required)' })

            expect(line).toContain('status=428')
            expect(line).toContain('reason=Stream Errored (restart required)')
        })

        test('includes the stream error node class, which is what tells the stanza apart', () => {
            const lastDisconnect = {
                error: {
                    message: 'Stream Errored (unknown)',
                    output: { statusCode: 515 },
                    data: { reasonNode: { tag: 'ack', attrs: { class: 'status' } } },
                },
            }

            const line = buildConnectionCloseLine({ ...streamErrorOf(lastDisconnect), statusCode: 515 })

            expect(line).toContain('status=515')
            expect(line).toContain('node=ack/status')
        })

        test('says unknown instead of inventing a cause', () => {
            const line = buildConnectionCloseLine({})

            expect(line).toContain('status=unknown')
            expect(line).toContain('reason=unknown')
            expect(line).not.toContain('node=')
        })
    })

    describe('createTeeStream', () => {
        test('writes every chunk to the file and to the observable stream', () => {
            const file = collect()
            const stdout = collect()
            const tee = createTeeStream(file.stream, stdout.stream)

            tee.write('connection closed status=428\n')

            expect(file.text()).toContain('connection closed status=428')
            expect(stdout.text()).toContain('connection closed status=428')
        })

        test('keeps the observable stream alive when the file stream fails', () => {
            const stdout = collect()
            const broken = new Writable({
                write(_chunk, _encoding, callback) {
                    callback(new Error('disk full'))
                },
            })
            const tee = createTeeStream(broken, stdout.stream)
            tee.on('error', () => undefined)

            tee.write('still visible\n')

            expect(stdout.text()).toContain('still visible')
        })
    })
})
