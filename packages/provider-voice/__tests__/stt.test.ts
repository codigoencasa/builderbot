import { describe, expect, jest, test } from '@jest/globals'
import OpenAI from 'openai'

import { transcribe } from '../src/stt'
import { SttModel } from '../src/types'

describe('#transcribe', () => {
    const native = 'https://api.openai.com/v1'
    const gateway = 'https://gateway.example/v1'
    const pcm = Buffer.from([1, 0, 255, 255, 2, 0, 254, 255])

    test.each([
        { baseURL: native, model: undefined, expected: 'gpt-transcribe' },
        { baseURL: `${native}/`, model: undefined, expected: 'gpt-transcribe' },
        { baseURL: native, model: SttModel.Whisper1, expected: 'whisper-1' },
        { baseURL: native, model: SttModel.Gpt4oMiniTranscribe, expected: 'gpt-4o-mini-transcribe' },
        { baseURL: gateway, model: undefined, expected: 'gpt-4o-mini-transcribe' },
        { baseURL: gateway, model: 'custom-model', expected: 'custom-model' },
        { baseURL: gateway, model: 'gpt-transcribe', expected: 'gpt-transcribe' },
    ])('uploads WAV with $expected on $baseURL', async ({ baseURL, model, expected }) => {
        const fetch = jest.fn<NonNullable<ConstructorParameters<typeof OpenAI>[0]>['fetch']>(async (input, init) => {
            const request = new Request(input, init)
            expect(request.url).toBe(`${baseURL.replace(/\/+$/, '')}/audio/transcriptions`)
            expect(request.method).toBe('POST')

            const form = await request.formData()
            expect(form.get('model')).toBe(expected)
            if (baseURL !== gateway && expected === 'gpt-transcribe') {
                expect(form.getAll('languages[]')).toEqual(['es'])
                expect(form.has('language')).toBe(false)
            } else {
                expect(form.get('language')).toBe('es')
                expect(form.has('languages[]')).toBe(false)
            }
            const wav = form.get('file')
            if (!(wav instanceof File)) throw new Error('Expected a WAV file')
            expect(wav.name).toBe('utterance.wav')
            expect(wav.type).toBe('audio/wav')
            const bytes = Buffer.from(await wav.arrayBuffer())
            expect(bytes.toString('ascii', 0, 4)).toBe('RIFF')
            expect(bytes.toString('ascii', 8, 12)).toBe('WAVE')
            expect(bytes.readUInt32LE(24)).toBe(16000)
            expect(bytes.subarray(44)).toEqual(pcm)
            return Response.json({ text: '  hola mundo  ' })
        })
        const client = new OpenAI({ apiKey: 'test', baseURL, fetch: Object.assign(fetch, { Response }), maxRetries: 0 })

        expect(await transcribe(client, pcm, { model, sampleRate: 16000, language: 'es' })).toBe('hola mundo')
        expect(fetch).toHaveBeenCalledTimes(1)
    })

    test('returns empty text and omits the language field when no hint is supplied', async () => {
        const client = new OpenAI({
            apiKey: 'test',
            baseURL: native,
            maxRetries: 0,
            fetch: async (input, init) => {
                const form = await new Request(input, init).formData()
                expect(form.has('language')).toBe(false)
                expect(form.has('languages[]')).toBe(false)
                return Response.json({ text: '' })
            },
        })

        expect(await transcribe(client, pcm, { sampleRate: 16000 })).toBe('')
    })
})
