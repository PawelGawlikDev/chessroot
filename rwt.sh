#!/bin/zsh

rwt() {
  emulate -L zsh

  if (( $# != 1 )); then
    print -u2 'Usage: rwt <name>'
    return 2
  fi

  local name=$1
  local checkout common_dir main_root worktrees target worktree_path

  if [[ ! "$name" =~ '^[A-Za-z0-9][A-Za-z0-9._-]*$' ]]; then
    print -u2 'Worktree name must start with a letter or digit and contain only letters, digits, dot, underscore, or hyphen.'
    return 2
  fi

  checkout=$(command git -C "$PWD" rev-parse --show-toplevel 2>/dev/null) || {
    print -u2 'rwt must be run from ChessRoot or one of its worktrees.'
    return 1
  }
  common_dir=$(command git -C "$checkout" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || {
    print -u2 'Could not locate the main ChessRoot repository.'
    return 1
  }
  main_root=${common_dir:h}

  if [[ ! -f "$main_root/package.json" ]] ||
    ! command grep -Eq '"name"[[:space:]]*:[[:space:]]*"chessroot"' "$main_root/package.json"; then
    print -u2 'rwt must be run from ChessRoot or one of its worktrees.'
    return 1
  fi

  worktrees="$main_root/.worktrees"
  target="$worktrees/$name"
  if [[ -L "$worktrees" ]]; then
    print -u2 'Refusing to use a symlink as the .worktrees directory.'
    return 1
  fi
  if [[ -L "$target" ]]; then
    print -u2 'Refusing to remove a symlink as a worktree.'
    return 1
  fi

  worktree_path=$(command git -C "$main_root" worktree list --porcelain | command awk -v target="$target" '
    /^worktree / { path = substr($0, 10) }
    /^$/ { if (path == target) found = 1 }
    END { if (path == target) found = 1; if (found) print path }
  ')
  if [[ "$worktree_path" != "$target" ]]; then
    print -u2 "No registered worktree found at: $target"
    return 1
  fi

  if [[ "$checkout" == "$target" || "$PWD" == "$target"/* ]]; then
    print -u2 'Run rwt from the main repository or a different worktree, not from the worktree being removed.'
    return 1
  fi

  if ! command git -C "$main_root" worktree remove "$target"; then
    print -u2 'Could not remove the worktree. Ensure it has no uncommitted changes, or inspect it before using git worktree remove --force.'
    return 1
  fi

  print -r -- "Removed worktree: $target (branch retained)"
}

if [[ "$ZSH_EVAL_CONTEXT" != *:file ]]; then
  rwt "$@"
fi
