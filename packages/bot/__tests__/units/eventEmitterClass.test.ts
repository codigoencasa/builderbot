import { test } from 'uvu'
import * as assert from 'uvu/assert'

import { EventEmitterClass } from '../../src/core/eventEmitterClass'

test('listenerCount reflects on/off for an event', () => {
    const emitter = new EventEmitterClass<{ error: [Error] }>()
    const handler = () => {}

    assert.is(emitter.listenerCount('error'), 0)
    emitter.on('error', handler)
    assert.is(emitter.listenerCount('error'), 1)
    emitter.off('error', handler)
    assert.is(emitter.listenerCount('error'), 0)
})

test.run()
