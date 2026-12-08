import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

/**
 * The workspace Node floor, enforced from the manifests themselves. This is the only place the
 * workspace rule lives: a per-package suite can only see its own `engines.node`, so a relapse to
 * `>=18` in another manifest used to stay green while the gate claimed to enforce the rule.
 */
const repoRoot = fileURLToPath(new URL('../..', import.meta.url))
const MINIMUM_MAJOR = 20
const MINIMUM_VERSION = '20.0.0'

/** Manifests that must keep the simplest legal form rather than an `||` range. */
const SIMPLE_FLOOR_RANGES = {
    'packages/provider-email': '>=20',
    'packages/provider-voice-whatsapp': '>=20',
}

/**
 * `^20.3.0` -> 20, `~20.3` -> 20, `>=20` -> 20, `20.3.0` -> 20.
 * Every other form (`<=22`, `<21`, `>17`, `*`, an empty clause) is not a lower bound: it says
 * nothing provable about the versions the package admits, so it is rejected instead of being
 * read as its first digit run. The required floor is a major of 20; clauses that already state a
 * stricter 20.3 bound keep it, and the two packages on the simple `>=20` form stay valid.
 */
const LOWER_BOUND = /^(?:\^|~|>=)?(\d+)(?:\.\d+){0,2}$/

const isWorkspaceManifest = (file) => !file.includes('node_modules') && !file.includes('/dist/')

/** Tracked manifests only: what is committed is what the workspace publishes. */
const listManifests = () =>
    execFileSync('git', ['ls-files', '*package.json'], { cwd: repoRoot, encoding: 'utf8' })
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .filter(isWorkspaceManifest)

const readManifest = (manifestPath) =>
    JSON.parse(readFileSync(path.join(repoRoot, manifestPath), 'utf8'))

const manifests = listManifests()
const declarations = manifests
    .map((manifestPath) => ({ manifestPath, node: readManifest(manifestPath).engines?.node }))
    .filter((declaration) => declaration.node !== undefined)

/** Every reason `range` cannot be read as a Node 20.3+ floor, named by file and clause. */
const floorProblems = (manifestPath, range) => {
    if (typeof range !== 'string') {
        return [`${manifestPath}: engines.node is not a string (${typeof range})`]
    }

    const clauses = range.split('||').map((clause) => clause.trim())

    return clauses.flatMap((clause) => {
        if (clause === '') {
            return [`${manifestPath}: engines.node ${JSON.stringify(range)} contains an empty clause`]
        }

        const major = clause.match(LOWER_BOUND)?.[1]

        if (major === undefined) {
            return [
                `${manifestPath}: engines.node clause ${JSON.stringify(clause)} is not a lower bound ` +
                    `(expected ^X, ~X, >=X or a bare X)`,
            ]
        }

        return Number(major) < MINIMUM_MAJOR
            ? [
                  `${manifestPath}: engines.node clause ${JSON.stringify(clause)} admits Node ${major}, ` +
                      `below the required Node ${MINIMUM_VERSION} floor`,
              ]
            : []
    })
}

test('enumerates the tracked workspace manifests', () => {
    assert.ok(
        manifests.length >= 50,
        `git ls-files '*package.json' must enumerate the workspace, found ${manifests.length} manifests`
    )
    for (const manifestPath of ['package.json', 'packages/bot/package.json']) {
        assert.ok(manifests.includes(manifestPath), `${manifestPath} must be scanned`)
    }
    assert.ok(declarations.length > 0, 'at least one manifest must declare engines.node')
})

test('every engines.node declaration is a Node 20+ lower bound', () => {
    const problems = declarations.flatMap(({ manifestPath, node }) => floorProblems(manifestPath, node))

    assert.deepEqual(
        problems,
        [],
        `engines.node must be a Node ${MINIMUM_VERSION}+ lower bound in every workspace manifest ` +
            `(scanned ${manifests.length} manifests, ${declarations.length} engines.node declarations)`
    )
})

test('provider-email and provider-voice-whatsapp keep the simple floor form', () => {
    for (const [manifestPath, expected] of Object.entries(SIMPLE_FLOOR_RANGES)) {
        assert.ok(manifests.includes(`${manifestPath}/package.json`), `${manifestPath} must be scanned`)
        assert.equal(readManifest(`${manifestPath}/package.json`).engines?.node, expected, manifestPath)
    }
})
