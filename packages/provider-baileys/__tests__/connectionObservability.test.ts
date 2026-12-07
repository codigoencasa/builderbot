/**
 * LAYER: Infrastructure (tests)
 * Contains: connectionObservability — la línea de cierre de conexión y su salida observable.
 * Rules: Spec junto a su módulo fuente; sin red, sin base de datos, sin archivos.
 * BigO: O(1) score:5
 * keywords: [connectionObservability, buildConnectionCloseLine, writeConnectionClose, lastDisconnect, streamError]
 * GOAL: Un cierre de conexión deja una línea con su causa en el stream observable, no solo en un archivo,
 * y nada más del logger del provider (JIDs, errores crudos) llega a ese stream.
 */
import { describe, expect, test } from '@jest/globals'
import { readFileSync } from 'fs'
import { join } from 'path'

import { buildConnectionCloseLine, streamErrorOf, writeConnectionClose } from '../src/connectionObservability'

const collect = (): { log: (line: string) => void; write: (chunk: string) => boolean; text: () => string } => {
    const chunks: string[] = []
    return {
        log: (line: string) => {
            chunks.push(`${line}\n`)
        },
        write: (chunk: string) => {
            chunks.push(chunk)
            return true
        },
        text: () => chunks.join(''),
    }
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

    describe('writeConnectionClose', () => {
        test('writes the close line to the provider log and to the observable stream', () => {
            const file = collect()
            const stdout = collect()

            writeConnectionClose({ file, observable: stdout }, { statusCode: 428, reason: 'Connection Closed' })

            expect(file.text()).toContain('connection closed status=428')
            expect(stdout.text()).toContain('connection closed status=428')
            expect(stdout.text().endsWith('\n')).toBe(true)
        })

        test('keeps the observable line when the provider log throws', () => {
            const stdout = collect()
            const broken = {
                log: () => {
                    throw new Error('disk full')
                },
            }

            expect(() =>
                writeConnectionClose({ file: broken, observable: stdout }, { statusCode: 515, reason: 'x' })
            ).not.toThrow()
            expect(stdout.text()).toContain('status=515')
        })
    })

    describe('provider logger', () => {
        test('keeps writing only to its log file, so JIDs and raw errors never reach stdout', () => {
            const source = readFileSync(join(__dirname, '../src/bailey.ts'), 'utf8')
            const consoleInit = source.match(/this\.logger = new Console\(\{([\s\S]*?)\}\)/)?.[1] ?? ''

            expect(consoleInit).toContain('stdout: this.logStream')
            expect(consoleInit).toContain('stderr: this.logStream')
            expect(consoleInit).not.toContain('process.')
        })
    })
})
