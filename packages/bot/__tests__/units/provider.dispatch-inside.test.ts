import { test } from 'uvu'
import * as assert from 'uvu/assert'

import { TestProvider } from '../../src/provider/providerMock'

test('ProviderClass.dispatchInside normalizes from with removePlus', () => {
    const provider = new TestProvider()
    const received: Array<{ body: string; name: string; from: string }> = []

    provider.on('message', (payload) => {
        received.push(payload)
    })

    provider.dispatchInside({
        body: 'hola',
        name: 'Tester',
        from: '+57 300 123 4567',
    })

    assert.is(received.length, 1)
    assert.equal(received[0], {
        body: 'hola',
        name: 'Tester',
        from: '573001234567',
    })
})

test('ProviderClass.dispatchInside keeps already-normalized from unchanged', () => {
    const provider = new TestProvider()
    const received: Array<{ body: string; name: string; from: string }> = []

    provider.on('message', (payload) => {
        received.push(payload)
    })

    provider.dispatchInside({
        body: 'ping',
        name: 'Tester',
        from: '573001234567',
    })

    assert.is(received.length, 1)
    assert.is(received[0].from, '573001234567')
})

test.run()
