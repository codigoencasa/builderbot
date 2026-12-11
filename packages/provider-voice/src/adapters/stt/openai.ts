/**
 * LAYER: Infrastructure
 * Contains: OpenAISTTAdapterOptions, OpenAISTTAdapter
 * Rules: Implements ports from Application. Can use any framework.
 * BigO: O(1) score:5
 * keywords: [OpenAISTTAdapterOptions, OpenAISTTAdapter]
 * GOAL: Own the "openai" concern of the provider-voice package.
 */
import OpenAI from 'openai'

import { transcribe } from '../../stt'
import type { ISttAdapter } from '../index'

export interface OpenAISTTAdapterOptions {
    /** OpenAI API key. Get it at platform.openai.com/api-keys */
    apiKey: string
    /** Transcription model. Defaults to 'gpt-transcribe' on the OpenAI API. */
    model?: string
}

/**
 * STT adapter for the OpenAI transcription API.
 * Default adapter used when no custom STT adapter is provided.
 *
 * @example
 * new OpenAISTTAdapter({ apiKey: 'sk-...', model: 'gpt-transcribe' })
 */
export class OpenAISTTAdapter implements ISttAdapter {
    private readonly client: OpenAI
    private readonly model: string | undefined

    constructor(options: OpenAISTTAdapterOptions) {
        if (!options.apiKey)
            throw new Error('[OpenAISTTAdapter] apiKey is required. Get it at platform.openai.com/api-keys')
        this.client = new OpenAI({ apiKey: options.apiKey })
        this.model = options.model
    }

    /**
     * Transcribe raw PCM audio using OpenAI.
     * @param pcm        16-bit LE mono PCM buffer.
     * @param sampleRate Sample rate of the provided PCM in Hz.
     * @param language   Optional ISO-639-1 language hint (e.g. 'es', 'en').
     * @returns Recognized text, trimmed. Empty string when nothing is heard.
     */
    async transcribe(pcm: Buffer, sampleRate: number, language?: string): Promise<string> {
        return transcribe(this.client, pcm, { model: this.model, sampleRate, language })
    }
}
