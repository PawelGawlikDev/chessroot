# AGENTS.md

Project instructions for AI coding agents working in this repository.

## Project overview

ChessRoot (npm package name: `chessroot`) is a web-based chess application built with **Angular 22**. It features interactive game play, PGN import/export, move analysis, and deploys to Cloudflare Workers.

Key libraries:

- **Angular 22** — standalone components, signals, signal-based inputs/outputs
- **NgRx** (store, effects, signals via `@ngrx/signals`) — state management
- **Chessground** — board UI
- **chess.js / chessops / @mliebelt/pgn-parser** — game logic, analysis, PGN handling
- **RxJS** — reactive streams
- **Vitest** — unit tests (via `@angular/build:unit-test`, config in `vitest.config.ts`)
- **Playwright** — end-to-end tests (`playwright.config.ts`)
- **Cloudflare Workers (Wrangler)** — deployment

## Package manager

This project uses **Yarn 4 (Berry)** with the `node-modules` linker. The version is pinned via `"packageManager": "yarn@4.17.1"` in `package.json` and `yarnPath` in `.yarnrc.yml`.

**Always run project commands with `yarn`. Never use `npm`, `npx`, `pnpm`, or global binaries for this project's scripts.**

- Install dependencies: `yarn install` (CI uses `yarn install --frozen-lockfile`)
- Run a script: `yarn <script>`
- Run the Angular CLI: `yarn ng <command>` (e.g. `yarn ng generate component foo`)
- Do not edit `yarn.lock` by hand — let Yarn manage it.

## Common commands

| Task                               | Command                                                     |
| ---------------------------------- | ----------------------------------------------------------- |
| Install dependencies               | `yarn install`                                              |
| Dev server (http://localhost:4200) | `yarn start`                                                |
| Production build (`dist/`)         | `yarn build`                                                |
| Build + upload maps to Sentry      | `yarn build:release` (prod), `yarn build:dev:release` (dev) |
| Lint (ESLint)                      | `yarn lint`                                                 |
| Format all files (Prettier)        | `yarn prettier`                                             |
| Unit tests (Vitest)                | `yarn test`                                                 |
| Unit tests with coverage           | `yarn test:coverage`                                        |
| Unit tests (UI mode)               | `yarn test:ui`                                              |
| E2E tests (Playwright)             | `yarn e2e`                                                  |
| E2E with debugger                  | `yarn e2e:debug`                                            |
| Conventional commit (Commitizen)   | `yarn cz`                                                   |
| Release (standard-version)         | `yarn release` (normally run by the Release workflow)       |
| Promote release to production      | Run the **Deploy Production** workflow with the release tag |
| Deploy to Cloudflare Workers       | `yarn deploy` (production), `yarn deploy:dev` (development) |

### Sentry

Errors and automatic Release Health sessions are reported to the `pawe-gawlik/chessroot` project.
CI passes the release tag to the build as `SENTRY_RELEASE`, so `src/main.ts` reports exactly the
deployed tag (for example `v1.10.0`); local builds fall back to `v` + the `package.json` version.
After successful CI deployment, `yarn sentry:release <tag>` creates and finalizes the matching release
in one command so it appears before any error events. Each pipeline then registers a Sentry deployment
for the same tag in its respective environment (`development` or `production`). Do not rely on healthy
sessions or Debug ID uploads to create a visible release or associate it with an environment.
For manual deploys, run `yarn sentry:release vX.Y.Z` with the deployed version afterward, followed by
`yarn sentry-cli releases deploys --org pawe-gawlik --project chessroot vX.Y.Z new --env <environment>`.

Release flow: merging to `master` runs the **Release** workflow, which bumps the version, commits,
tags `vX.Y.Z`, and pushes; the tag push deploys development. The workflow uses the `RELEASE_TOKEN`
secret (owner PAT with `contents: write`) because `GITHUB_TOKEN` pushes do not trigger other workflows
or bypass the owner-only tag ruleset. Manual `yarn release` remains available. Production is promoted
manually from the same tag through the **Deploy Production** workflow (`workflow_dispatch`), which
checks out the tag and verifies that the development deployment for that commit succeeded.

- Environment is compiled through `angular.json`'s `SENTRY_ENVIRONMENT` define: `production` by default,
  `development` for development builds. `yarn start` disables reporting through `isDevMode()`.
- Both environments upload Debug ID artifact bundles. Production removes the `.map` files from `dist/`
  before the Workers upload (`yarn build:release`); development retains them for browser debugging
  (`yarn build:dev:release`). `yarn build:dev` builds without Sentry credentials for local inspection.
  Sentry events must be delivered through the same-origin `/_sentry` tunnel; do not add direct
  Sentry ingest hosts to `connect-src` in `public/_headers`.
- Required CI secret: `SENTRY_AUTH_TOKEN` (scope `org:ci`). Locally it goes in `.sentryclirc`, which
  is gitignored. Never commit an auth token; the browser DSN in `src/main.ts` is public by design.
- Required CI secret: `RELEASE_TOKEN` (owner PAT with `contents: write`) for the **Release** workflow
  to push the release commit and tag. Do not reuse the Sentry token for this.

## Repository structure

```
src/
  app/
    components/     -- UI components
    services/       -- API services, auth
    state/          -- NgRx store
    model/          -- Types and interfaces
    utils/          -- Pure utility functions
    achievements/   -- Achievement definitions and checkers
e2e/                -- Playwright end-to-end tests
```

## Code conventions

- TypeScript with strict mode
- Angular standalone components (no NgModules)
- Signals for state management; NgRx for app-wide state
- Run `yarn lint` and `yarn prettier` before finishing changes
- Conventional Commits enforced by commitlint + Husky; lint-staged runs `eslint --fix` and `prettier --write` on staged files
  - Allowed types: `feat`, `fix`, `refactor`, `docs`, `test`, `chore`, `perf`, `style`, `build`, `ci`, `revert`
- Prettier: single quotes, print width 100, `angular` HTML parser
- Releases/changelog generated with standard-version (CHANGELOG.md)

## CI

The **PR checks** workflow runs lint and tests on every pull request, including external PRs, on Node
22 with read-only permissions and no deployment secrets. Owner pushes to `master` start **Release**,
which bumps/tags/pushes without repeating checks; the tag deploys development. Production runs lint
and tests again on the selected tag before building and deploying. Release and deployment jobs check
both `github.actor` and `github.triggering_actor` against `PawelGawlikDev`. Production uses the protected
`production` environment and requires owner approval. See `SECURITY.md` before changing these controls.

## Working in this repo (for agents)

1. Read `README.md`, `CONTRIBUTING.md`, and `DESIGN.md` for context before large changes.
2. Install dependencies with `yarn install` if `node_modules` is missing or out of date.
3. Make minimal, focused changes that follow existing patterns.
4. Verify your work before finishing:
   - `yarn lint` — no new lint errors
   - `yarn build` — no build errors
   - `yarn test` — relevant unit tests pass (add/update tests when changing behavior)
   - `yarn e2e` — when the change affects user-facing flows
5. Format changed files with `yarn prettier` (or let lint-staged handle it on commit).
6. Do not commit changes unless the user asks.

## Parallel worktrees

Use one independent Git worktree and branch per coding agent. Keep local worktrees under the
ignored `.worktrees/` directory, and do not edit files in another agent's checkout. From the
repository root, create a worktree and branch with `cwt <name> [branch]` if the shell shortcut
is configured, or use:

```sh
git worktree add .worktrees/<name> -b <branch-name>
cd .worktrees/<name>
yarn install --immutable
```

Each worktree is a separate checkout and needs its own dependencies; do not share or symlink
`node_modules`. Before merging work, inspect `git worktree list` and verify the branch in its
own checkout with the relevant project checks. After merging or discarding the work, remove the
checkout with `git worktree remove .worktrees/<name>`, then confirm the remaining checkouts with
`git worktree list`. Keep shared Git operations such as branch deletion or worktree removal
coordinated, and never clean up a worktree another agent is using.

The root `cwt.sh` script defines the `cwt` zsh function when sourced. Add this line to `~/.zshrc` to
source it:

```sh
[[ -r "$HOME/chessroot/cwt.sh" ]] && source "$HOME/chessroot/cwt.sh"
```

Then `cwt board-ui` creates `.worktrees/board-ui` on branch `agent/board-ui` and installs
dependencies there.

From the repository root, `./cwt.sh board-ui` provides the same command without sourcing the function.

<!-- antislop:start -->

## antislop

For UI, copy, people, mobile layout, code comments, or a pixel clone from a reference, read these installed skill files directly (use these paths even if a same-named global skill exists):

- Core filter, UI, copy, or code comments: `antislop`: `.opencode/skills/antislop/SKILL.md`
- UI / visual: `antislop-ui`: `.opencode/skills/antislop-ui/SKILL.md`
- Copy & text: `antislop-copywriting`: `.opencode/skills/antislop-copywriting/SKILL.md`
- People: `antislop-human`: `.opencode/skills/antislop-human/SKILL.md`
- Mobile / responsive: `antislop-layoutmobile`: `.opencode/skills/antislop-layoutmobile/SKILL.md`
- Code comments: `antislop-code`: `.opencode/skills/antislop-code/SKILL.md`
- Pixel clone or measured design spec: `antislop-pixel`: `.opencode/skills/antislop-pixel/SKILL.md`
  Before starting UI, web, copy, or code comment work, follow the core's "Two Usage Modes" section in strict order: explicit session instruction first, then global preference, then ask. A session instruction always wins. For a resolved mode, say `antislop active: <mode> (session override).` or `antislop active: <mode> (global preference).` once before presenting findings or making edits, using the actual mode and source. Acknowledging the user's request without naming the source does not replace this notice. For a task with no UI, copy, interface, or comment surface, do not load or apply antislop and do not ask the mode question.
  Only an explicit choice of antislop during or after selects a session mode. A request to review, audit, or avoid file edits does not select a mode; read the global preference in that case. Another skill's mode does not select antislop's mode.
  If the mode is unresolved, ask during/after and end the response; wait for the answer before any UI review, planning, or concept. For read-only tasks, put the active-mode notice only at the start of the final answer, never in progress messages. For editing tasks, announce before the first edit and omit it from the final answer.
  To update antislop later: `npx antislop-ai --update`, or run `npx antislop-ai` and pick Overwrite them.

<!-- antislop:end -->
