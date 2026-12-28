# GitHub Actions pipelines

Two workflows power the deploy story:

## `ci.yml` — the PR gate

Runs on every push and PR:

- Install deps (pnpm, with lockfile frozen)
- `prisma generate`
- `pnpm typecheck`
- `pnpm build` (stubbed env — catches Next.js build errors)

If this fails on a PR, merge should be blocked. Set that in GitHub repo
settings: **Settings → Branches → Add rule for `main` → Require status check
`CI / typecheck + build`**.

## `deploy.yml` — the auto-deploy

Runs on every push to `main` (and via `workflow_dispatch`):

1. `vercel pull` — pulls env + build config.
2. `vercel build --prod` — builds locally in the runner.
3. `vercel deploy --prebuilt --prod` — uploads the prebuilt artifact.
4. Waits 20s for the `brag-three.vercel.app` alias to flip.
5. Runs `pnpm eval` against the live prod URL as a smoke test.

If the smoke test fails, Vercel already shipped the deploy — the rollback is
manual (`vercel rollback` or clicking "Promote to prod" on the previous
deploy in the Vercel dashboard). This is intentional: for a portfolio, a 5-min
rollback window is acceptable.

## One-time setup

The deploy workflow needs the Vercel token as a GitHub Actions secret.

```bash
# Using the GitHub CLI (replace with your actual token):
gh secret set VERCEL_TOKEN \
  --repo RishiRewadkar/mergestory \
  --body "vcp_XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX"
```

Or via the web UI: **Settings → Secrets and variables → Actions → New
repository secret**, name `VERCEL_TOKEN`.

The project/org IDs live in plaintext in `deploy.yml` (they're not secrets).

## Why not Vercel's native GitHub integration?

Vercel has a one-click GitHub integration that would also auto-deploy on push.
We're using GitHub Actions instead because:

1. **In-repo visibility.** The pipeline lives in `.github/workflows/` where
   anyone reviewing the repo can see what happens on merge.
2. **Deterministic.** Actions runs a build in a reproducible Ubuntu env, not a
   Vercel build container that we can't inspect.
3. **Adds a smoke test.** The post-deploy `pnpm eval` run catches regressions
   that pass `next build` but fail against the live MCP endpoint.
4. **Portable.** If we ever move off Vercel, the deploy step changes but the
   CI gate stays identical.

Both approaches can coexist. If you also connect Vercel's native GitHub
integration, you get preview deploys per PR for free; our `deploy.yml` would
still run on `main` pushes and would be the authoritative smoke test.
