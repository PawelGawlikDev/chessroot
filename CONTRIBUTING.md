# Contributing to ChessRoot

Thanks for your interest in contributing!

## Getting started

1. Fork the repository
2. Clone your fork: `git clone https://github.com/your-username/chessroot.git`
3. Install dependencies: `yarn install`
4. Run the dev server: `ng serve`

## Development

### Project structure

```
src/
  app/
    components/     -- UI components
    services/       -- API services, auth
    state/          -- NgRx store
    model/          -- Types and interfaces
    utils/          -- Pure utility functions
    achievements/   -- Achievement definitions and checkers
```

### Code style

- TypeScript with strict mode
- Angular standalone components (no NgModules)
- Signals for state management
- Run `yarn lint` before committing
- Run `yarn prettier` to format code

### Commit conventions

This project uses [Conventional Commits](https://www.conventionalcommits.org/):

```
feat: add new feature
fix: correct a bug
refactor: restructure without changing behaviour
docs: update documentation
```

For an optional local draft, set a GitHub ticket ID before running `git commit`:

```sh
CHESSROOT_TICKET=CHESS-123 git commit
```

The `prepare-commit-msg` hook asks the configured OpenCode `tester` agent to draft one subject
from the staged diff only. You can also omit the environment variable and enter the ticket ID at
the terminal prompt. Accepted IDs include `#123`, `CHESS-123`, and `owner/repo#123`.

The hook does not replace a message supplied with `git commit -m` or by `yarn cz`. Review the
draft in the editor before committing. If OpenCode is unavailable, the ticket is missing, or
generation fails, the hook keeps the existing template and lets you enter a message manually.

### Parallel coding with Git worktrees

Give each coding agent its own worktree and branch. From the repository root, create a local
worktree under the ignored `.worktrees/` directory with `cwt board-ui` if the optional zsh
shortcut is configured. It creates branch `agent/board-ui` by default and installs dependencies.
Without the shortcut, use Git and Yarn directly:

```sh
git worktree add .worktrees/board-ui -b agent/board-ui
cd .worktrees/board-ui
yarn install --immutable
```

Do not share or symlink `node_modules`, and do not edit across worktree directories. Inspect
active checkouts with `git worktree list`; run the relevant checks in each worktree before
merging its branch. When the checkout is no longer in use, remove it with
`git worktree remove .worktrees/board-ui` and inspect `git worktree list` again. Coordinate
removal with the agent using that worktree.

## Pull request process

1. Create a feature branch from `main`
2. Make your changes
3. Run `yarn lint` and `yarn build` to verify
4. Open a PR targeting `main`
5. A maintainer will review and merge

## Questions?

Open a [discussion](https://github.com/PawelGawlikDev/chessroot/discussions) or contact the maintainer directly.
