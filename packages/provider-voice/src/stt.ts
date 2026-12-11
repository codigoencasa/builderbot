/**
 * LAYER: Infrastructure
 * Contains: Stt, TranscribeOptions
 * Rules: Implements ports from Application. Can use any framework.
 * BigO: O(1) score:5
 * keywords: [Stt, TranscribeOptions]
 * GOAL: Own the "stt" concern of the provider-voice package.
 */
import OpenAI, { toFile } from 'openai'

import { pcmToWav } from './audio'
import { SttModel } from './types'

export interface TranscribeOptions {
    /** OpenAI transcription model. Defaults to GPT-Transcribe on the OpenAI API. */
    model?: string
    /** Language hint (ISO-639-1), e.g. 'es'. */
    language?: string
    /** Sample rate of the provided PCM. */
    sampleRate: number
}

/**
 * Transcribe a raw 16-bit PCM (mono) utterance using the OpenAI transcription API.
 * Wraps the PCM into a WAV container before upload.
 *
 * @returns The recognized text, trimmed. Empty string when nothing is heard.
 */
export const transcribe = async (client: OpenAI, pcm: Buffer, options: TranscribeOptions): Promise<string> => {
    const wav = pcmToWav(pcm, options.sampleRate)
    const file = await toFile(wav, 'utterance.wav', { type: 'audio/wav' })

    // The OpenAI SDK also accepts OPENAI_BASE_URL. Other endpoints decide which models they serve.
    const isOpenAI = client.baseURL.replace(/\/+$/, '') === 'https://api.openai.com/v1'
    const model = options.model ?? (isOpenAI ? SttModel.GptTranscribe : SttModel.Gpt4oMiniTranscribe)
    // GPT-Transcribe uses a list of language hints; keep the legacy field for other models and gateways.
    const useLanguageList = isOpenAI && model === SttModel.GptTranscribe
    const params = { file, model, language: useLanguageList ? undefined : options.language }
    const result = await client.audio.transcriptions.create(
        params,
        useLanguageList && options.language ? { body: { ...params, languages: [options.language] } } : undefined
    )

    return (result.text ?? '').trim()
}
