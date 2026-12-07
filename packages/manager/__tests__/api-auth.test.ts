import { once } from 'events'
import crypto from 'crypto'
import { test } from 'uvu'
import * as assert from 'uvu/assert'

import { BotManagerApi } from '../src/api'
import { BotManager } from '../src/bot-manager'

const KEY = 'secret-api-key'

test('API key check accepts only the exact key, via a constant-time compare', async () => {
    const api = new BotManagerApi(new BotManager(), { port: 0, apiKey: KEY, rateLimit: false })
    api.start()
    const server = (api as any).app.server
    if (!server.listening) await once(server, 'listening')
    const url = `http://127.0.0.1:${server.address().port}/api/flows`

    const original = crypto.timingSafeEqual
    let calls = 0
    ;(crypto as any).timingSafeEqual = (a: any, b: any) => {
        calls++
        return original(a, b)
    }
    const status = async (headers: Record<string, string>) => (await fetch(url, { headers })).status
    try {
        assert.is(await status({ 'X-API-Key': KEY }), 200)
        assert.is(await status({ Authorization: `Bearer ${KEY}` }), 200)
        assert.is(await status({ 'X-API-Key': 'wrong-api-key!' }), 401)
        assert.is(await status({ 'X-API-Key': 'short' }), 401)
        assert.is(await status({ 'X-API-Key': `${KEY}-longer` }), 401)
        assert.is(await status({}), 401)
        assert.ok(calls > 0, 'expected crypto.timingSafeEqual to be used for the key comparison')
    } finally {
        ;(crypto as any).timingSafeEqual = original
        const closed = once(server, 'close')
        api.stop()
        await closed
    }
})

test.run()
