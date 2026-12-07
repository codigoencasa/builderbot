# Dev releases: an alpha is published only after the merge into `builderbot-dev`

Every PR targeting `builderbot-dev` runs the dev workflow's validation (tests, build, generated templates and this guard), but never the alpha-release job.
The alpha is published when the PR is accepted: merging it pushes to `builderbot-dev`, and that push runs the same workflow with the release job enabled.
Opening, updating or re-running a PR never authenticates against npm, bumps versions or publishes.

## Release policy

| Event | Alpha-release job |
| --- | --- |
| Any PR to `builderbot-dev` (same repository or fork, any head branch) | Skipped; validation still runs. |
| Push to `builderbot-dev` (a merged PR or a direct push) | Publishes `<version>-alpha.<run_number>` with dist-tag `alpha`, after tests and build pass. |
| Manual `workflow_dispatch` with `dry_run: true` | Auth/report-only; no version bump or publish. |
| Manual `workflow_dispatch` with `dry_run: false` | Explicit manual release. |

PR validation runs are cancelled when a newer commit arrives on the same PR. A running publication on `builderbot-dev` is never cancelled: two quick merges queue one after the other, so no alpha is left half published.

## Verify the guard locally

```bash
node --test scripts/tests/dev-release-guard.test.mjs
```

The tests read the actual workflow triggers and conditions and cover PRs (including forks), pushes to `builderbot-dev` and other branches, cancellation and both manual-dispatch modes, without credentials, version changes or npm publication.
The dev test job runs this command before any release can become eligible.
