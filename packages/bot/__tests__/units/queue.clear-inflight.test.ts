import { test } from 'uvu'
import * as assert from 'uvu/assert'

import { Queue } from '../../src/utils/queueClass'

const mockLogger: Console = { log: () => {}, error: () => {} } as unknown as Console

test('Queue - clearQueue with in-flight item does not spawn a second concurrent pump', async () => {
    const queue = new Queue<string>(mockLogger, 1, 5000)
    let active = 0
    let maxActive = 0
    const order: string[] = []
    let releaseFirst!: () => void
    const firstDone = new Promise<void>((resolve) => {
        releaseFirst = resolve
    })

    const p1 = queue.enqueue(
        'u1',
        async () => {
            active++
            maxActive = Math.max(maxActive, active)
            order.push('t1-start')
            await firstDone
            order.push('t1-end')
            active--
        },
        'ref-1'
    )

    // Pending item waiting behind t1 (concurrencyLimit = 1)
    const p2 = queue.enqueue(
        'u1',
        async () => {
            order.push('t2-should-not-run')
        },
        'ref-2'
    )

    // Let t1 start and be in-flight
    await new Promise((r) => setTimeout(r, 10))
    assert.is(active, 1)

    // Clear queue while t1 is still in-flight: cancels t2, must keep single pump active
    const remaining = await queue.clearQueue('u1')
    assert.is(remaining, 0)
    assert.is(await p2, 'success')

    // Enqueue t3 while t1 is STILL in-flight: must wait for t1 (concurrencyLimit = 1)
    const p3 = queue.enqueue(
        'u1',
        async () => {
            active++
            maxActive = Math.max(maxActive, active)
            order.push('t3-start')
            await new Promise((r) => setTimeout(r, 10))
            order.push('t3-end')
            active--
        },
        'ref-3'
    )

    // Give event loop a chance to wrongly run t3 concurrently if a duplicate pump spawned
    await new Promise((r) => setTimeout(r, 25))
    assert.is(maxActive, 1, `maxActive debe mantenerse en 1 mientras t1 sigue en vuelo (fue ${maxActive})`)

    releaseFirst()
    await Promise.all([p1, p3])

    assert.is(maxActive, 1, `maxActive no debe exceder concurrencyLimit=1 (fue ${maxActive})`)
    assert.equal(order, ['t1-start', 't1-end', 't3-start', 't3-end'])
})

test('Queue - clearQueue while in-flight followed by re-entrant enqueue does not deadlock', async () => {
    const queue = new Queue<string>(mockLogger, 1, 500)
    const order: string[] = []

    const res = await queue.enqueue(
        'u2',
        async () => {
            order.push('parent-start')
            await new Promise((r) => setTimeout(r, 5))
            await queue.clearQueue('u2')
            await queue.enqueue(
                'u2',
                async () => {
                    order.push('child-run')
                },
                'child-ref'
            )
            order.push('parent-end')
        },
        'parent-ref'
    )

    assert.is(res, 'success')
    assert.equal(order, ['parent-start', 'child-run', 'parent-end'])
})

test.run()
