/**
 * LAYER: Infrastructure
 * Contains: connectionObservability — la línea de cierre de conexión y el stream que la vuelve observable.
 * Rules: Sin frameworks, sin I/O propio. Puro salvo el tee, que solo reescribe chunks.
 * BigO: O(1) score:5
 * keywords: [connectionObservability, buildConnectionCloseLine, createTeeStream, streamErrorOf, lastDisconnect]
 * GOAL: Que un cierre de conexión deje su causa en el stream observable (stdout) y no solo en
 * `baileys.log`: un diagnóstico de «sesión abierta y sorda» empezaba leyendo un archivo dentro del
 * contenedor que nadie ve desde la plataforma.
 */
import { Writable } from 'stream'

/** Lo que un `connection.update` con `connection: 'close'` sabe de su propio cierre. */
export type ConnectionCloseInput = {
    statusCode?: number | null
    reason?: string | null
    /** Tag del nodo que causó el stream error (`ack`, `stream:error`, …) */
    nodeTag?: string | null
    /** Clase del nodo (`status`, `server_sync`, …): lo que distingue un corte de otro */
    nodeClass?: string | null
}

/**
 * Extrae la causa de un `lastDisconnect` de Baileys sin confiar en su forma exacta:
 * el nodo de razón vive en `error.data.reasonNode` en las versiones que lo exponen.
 */
export const streamErrorOf = (lastDisconnect?: { error?: unknown } | null): ConnectionCloseInput => {
    const error = lastDisconnect?.error as
        | { message?: string; output?: { statusCode?: number }; data?: { reasonNode?: { tag?: string; attrs?: { class?: string } } } }
        | undefined

    return {
        statusCode: error?.output?.statusCode ?? null,
        reason: error?.message ?? null,
        nodeTag: error?.data?.reasonNode?.tag ?? null,
        nodeClass: error?.data?.reasonNode?.attrs?.class ?? null,
    }
}

/**
 * Línea única de cierre: estado, motivo y —cuando existe— el nodo del stream error.
 * Nunca inventa una causa: lo que no se sabe se dice `unknown`.
 */
export const buildConnectionCloseLine = (input: ConnectionCloseInput): string => {
    const status = input.statusCode ?? 'unknown'
    const reason = input.reason ?? 'unknown'
    const node = [input.nodeTag, input.nodeClass].filter(Boolean).join('/')

    return `[baileys] connection closed status=${status} reason=${reason}${node ? ` node=${node}` : ''}`
}

/**
 * Escribe cada chunk en dos destinos. El primario es el archivo de siempre; el secundario es el
 * stream observable. Un destino roto no puede tumbar el otro: el log de diagnóstico es lo último
 * que se puede perder.
 */
export const createTeeStream = (primary: NodeJS.WritableStream, secondary: NodeJS.WritableStream): Writable => {
    primary.on?.('error', () => undefined)

    return new Writable({
        write(chunk, _encoding, callback) {
            try {
                primary.write(chunk)
            } catch {
                // El archivo de log es best-effort: no interrumpe la escritura observable.
            }
            try {
                secondary.write(chunk)
            } catch {
                // Ídem al revés.
            }
            callback()
        },
    })
}
