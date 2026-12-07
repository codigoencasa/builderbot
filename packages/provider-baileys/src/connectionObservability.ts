/**
 * LAYER: Infrastructure
 * Contains: connectionObservability — la línea de cierre de conexión y su salida observable.
 * Rules: Sin frameworks, sin I/O propio: los destinos se inyectan.
 * BigO: O(1) score:5
 * keywords: [connectionObservability, buildConnectionCloseLine, writeConnectionClose, streamErrorOf, lastDisconnect]
 * GOAL: Que un cierre de conexión deje su causa en el stream observable (stdout) y no solo en
 * `baileys.log`: un diagnóstico de «sesión abierta y sorda» empezaba leyendo un archivo dentro del
 * contenedor que nadie ve desde la plataforma.
 */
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

export type ConnectionCloseSinks = {
    /** El log del provider (`baileys.log`) */
    file: { log: (line: string) => void }
    /** El stream que la plataforma recolecta (stdout del contenedor) */
    observable: { write: (chunk: string) => boolean }
}

/**
 * Escribe la línea de cierre en el log del provider y en el stream observable. Solo esta línea
 * sale a stdout: el resto del logger del provider lleva JIDs y errores crudos y se queda en su
 * archivo. Un destino roto no puede tumbar el otro.
 */
export const writeConnectionClose = (sinks: ConnectionCloseSinks, input: ConnectionCloseInput): void => {
    const line = `[${new Date().toISOString()}] ${buildConnectionCloseLine(input)}`
    try {
        sinks.file.log(line)
    } catch {
        // El archivo de log es best-effort: no interrumpe la línea observable.
    }
    try {
        sinks.observable.write(`${line}\n`)
    } catch {
        // Ídem al revés.
    }
}
