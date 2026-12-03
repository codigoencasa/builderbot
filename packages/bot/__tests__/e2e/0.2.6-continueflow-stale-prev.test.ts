import { suite } from 'uvu'
import * as assert from 'uvu/assert'

import { setup, clear, parseAnswers } from '../../__mock__/env'
import { addKeyword, createBot, createFlow, EVENTS } from '../../src'
import { delay } from '../../src/utils'

const suiteCase = suite('Flujo: continueFlow no cae al índice 0 con prev de otro flujo')

suiteCase.before.each(setup)
suiteCase.after.each(clear)

suiteCase(
    'Un flujo con varios pasos no re-ejecuta la cola de un capture abandonado en cada paso',
    async ({ database, provider }) => {
        let tailCount = 0

        const flowA = addKeyword('startA')
            .addAnswer('Pregunta A', { capture: true }, async () => {})
            .addAction(async (_, { flowDynamic }) => {
                tailCount++
                await flowDynamic('Cola de A')
            })

        const flowB = addKeyword('startB')
            .addAction(async (_, { flowDynamic }) => {
                await flowDynamic('Paso B1')
            })
            .addAction(async (_, { flowDynamic }) => {
                await flowDynamic('Paso B2')
            })
            .addAction(async (_, { flowDynamic }) => {
                await flowDynamic('Paso B3')
            })

        await createBot({
            database,
            provider,
            flow: createFlow([flowA, flowB]),
        })

        await provider.delaySendMessage(0, 'message', { from: '100', body: 'startA' })
        await delay(80)
        await provider.delaySendMessage(0, 'message', { from: '100', body: 'startB' })
        await delay(300)

        const history = parseAnswers(database.listHistory).map((item) => item.answer)
        const b1Index = history.indexOf('Paso B1')
        const b3Index = history.indexOf('Paso B3')
        const tailAfterB1 = history.slice(b1Index + 1).filter((msg) => msg === 'Cola de A')

        assert.ok(b1Index !== -1, 'Paso B1 debe enviarse')
        assert.ok(b3Index > b1Index, 'Paso B3 debe enviarse después de Paso B1')
        assert.is(
            tailAfterB1.length,
            0,
            `Cola de A no debe re-ejecutarse durante los pasos de flowB (veces tras B1: ${tailAfterB1.length}, total: ${tailCount})`
        )
    }
)

suiteCase(
    'Mensajes concurrentes durante un flujo multipaso con gotoFlow no disparan re-entrada de continueFlow desde índice 0',
    async ({ database, provider }) => {
        let aiCalls = 0
        let tailCalls = 0

        const aiFlow = addKeyword(EVENTS.ACTION).addAction(async (ctx, { flowDynamic }) => {
            aiCalls++
            await delay(120)
            await flowDynamic(`AI:${ctx.body}`)
        })

        // m1 entra a Paso 1 (40ms) y en Paso 2 salta con gotoFlow(aiFlow), guardando aiFlow en DB.
        // m2 llega mientras m1 está en Paso 1 (t=15ms), capturando prevMsg = Paso 1 (nextFlow = [Paso 2]).
        // Cuando m2 termina Paso 1 (150ms) y llama flowDynamic, currentPrev ya es aiFlow (fuera de nextFlow):
        // antes del fix, continueFlow caía a index 0 y ejecutaba Paso 2 extra; luego el loop de sendFlow
        // volvía a ejecutar Paso 2 para m2 (3 ejecuciones en lugar de 2).
        const welcomeFlow = addKeyword(EVENTS.WELCOME)
            .addAction(async (ctx, { flowDynamic }) => {
                await delay(ctx.body === 'm1' ? 40 : 150)
                await flowDynamic(`PRE:${ctx.body}`)
            })
            .addAction(async (ctx, { flowDynamic, gotoFlow }) => {
                tailCalls++
                if (ctx.body === 'm1') {
                    return gotoFlow(aiFlow)
                }
                await flowDynamic(`DONE:${ctx.body}`)
            })

        await createBot({
            database,
            provider,
            flow: createFlow([welcomeFlow, aiFlow]),
        })

        provider.emit('message', { from: '200', body: 'm1', name: 'user' })
        await delay(15)
        provider.emit('message', { from: '200', body: 'm2', name: 'user' })

        await delay(900)

        assert.is(tailCalls, 2, `tailCalls esperado 2 (sin re-entrada de continueFlow), recibido ${tailCalls}`)
        assert.is(aiCalls, 1, `aiCalls esperado 1, recibido ${aiCalls}`)
    }
)

suiteCase(
    'Preserva continuaciones legítimas: capture multipaso con flowDynamic y flujo hijo anidado',
    async ({ database, provider }) => {
        const childFlow = addKeyword('hijo')
            .addAnswer('Pregunta hijo', { capture: true }, async (_, { flowDynamic }) => {
                await flowDynamic('Dinamico hijo')
            })
            .addAnswer('Final hijo')

        const parentFlow = addKeyword('inicio')
            .addAnswer('Pregunta padre', { capture: true }, async (_, { flowDynamic }) => {
                await flowDynamic('Dinamico padre')
            })
            .addAnswer('Elige hijo', { capture: true }, async () => {}, [childFlow])

        await createBot({
            database,
            provider,
            flow: createFlow([parentFlow]),
        })

        await provider.delaySendMessage(0, 'message', { from: '300', body: 'inicio' })
        await delay(80)
        await provider.delaySendMessage(0, 'message', { from: '300', body: 'respuesta padre' })
        await delay(80)
        await provider.delaySendMessage(0, 'message', { from: '300', body: 'hijo' })
        await delay(80)
        await provider.delaySendMessage(0, 'message', { from: '300', body: 'respuesta hijo' })
        await delay(200)

        const history = parseAnswers(database.listHistory).map((item) => item.answer)
        assert.equal(history, [
            'Pregunta padre',
            'respuesta padre',
            'Dinamico padre',
            'Elige hijo',
            'hijo',
            'Pregunta hijo',
            'respuesta hijo',
            'Dinamico hijo',
            'Final hijo',
        ])
    }
)

suiteCase.run()
