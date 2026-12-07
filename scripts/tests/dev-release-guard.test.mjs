import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const workflow = readFileSync(new URL('../../.github/workflows/releases-dev.yml', import.meta.url), 'utf8')
const [header, jobs] = workflow.split('\njobs:\n')
assert.ok(jobs, 'workflow must declare jobs')
const [validationJobs, releaseJob] = workflow.split('\n    release:\n')
assert.ok(releaseJob, 'release job must exist')
const releaseCondition = releaseJob.match(/^        if: \$\{\{ (.+) \}\}$/m)?.[1]
assert.ok(releaseCondition, 'release job must have an explicit condition')
const cancelCondition = header.match(/^    cancel-in-progress: \$\{\{ (.+) \}\}$/m)?.[1]
assert.ok(cancelCondition, 'concurrency must decide cancel-in-progress per event')

// These workflow expressions use the same boolean operators as JavaScript.
const evaluate = (expression, github, inputs = {}) =>
    runInNewContext(expression, { github, inputs }, { timeout: 100 })

const pullRequest = (ref, fork = false) => ({
    event_name: 'pull_request',
    ref: 'refs/pull/1/merge',
    event: { pull_request: { head: { ref, repo: { fork } } } },
})
const push = (branch) => ({ event_name: 'push', ref: `refs/heads/${branch}`, event: {} })
const dispatch = { event_name: 'workflow_dispatch', ref: 'refs/heads/builderbot-dev', event: {} }

test('PRs to builderbot-dev validate but never enter the release job', () => {
    assert.match(header, /pull_request:\s*\n\s*branches:\s*\n\s*- builderbot-dev/)
    assert.doesNotMatch(header, /paths-ignore:/)
    for (const command of ['pnpm test', 'pnpm run generate:check', 'pnpm run clean.lib && pnpm run build']) {
        assert.ok(validationJobs.includes(`run: ${command}`), command)
    }
    assert.ok(validationJobs.includes('run: node --test scripts/tests/dev-release-guard.test.mjs'))
    for (const ref of ['feat/feature', 'fix/docs', 'docs/readme', 'builderbot-dev']) {
        for (const fork of [false, true]) {
            assert.equal(evaluate(releaseCondition, pullRequest(ref, fork)), false, `${ref} fork=${fork}`)
        }
    }
})

test('a merge into builderbot-dev publishes the alpha after tests and build', () => {
    assert.match(header, /push:\s*\n\s*branches:\s*\n\s*- builderbot-dev/)
    assert.equal(evaluate(releaseCondition, push('builderbot-dev')), true)
    for (const branch of ['builderbot', 'builderbot-prod', 'feat/feature']) {
        assert.equal(evaluate(releaseCondition, push(branch)), false, branch)
    }
    assert.match(releaseJob, /needs: \[test, build\]/)
    assert.doesNotMatch(releaseJob, /continue-on-error:/)
})

test('a running alpha publication is never cancelled, PR validation still is', () => {
    assert.equal(evaluate(cancelCondition, pullRequest('feat/feature')), true)
    assert.equal(evaluate(cancelCondition, push('builderbot-dev')), false)
    assert.equal(evaluate(cancelCondition, dispatch), false)
})

test('manual dispatch retains both dry-run and real-release behavior', () => {
    const publishConditions = [...releaseJob.matchAll(/^              if: \$\{\{ (.+) \}\}$/gm)].map(
        (match) => match[1]
    )
    assert.equal(publishConditions.length, 3, 'dry-run report, real publish and version log have conditions')
    for (const dry_run of [false, true]) {
        assert.equal(evaluate(releaseCondition, dispatch, { dry_run }), true)
        assert.deepEqual(
            publishConditions.map((condition) => evaluate(condition, dispatch, { dry_run })),
            [dry_run, !dry_run, !dry_run]
        )
    }
})
