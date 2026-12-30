#!/bin/zsh

cwt() {
  emulate -L zsh

  if (( $# < 1 || $# > 2 )); then
    print -u2 'Usage: cwt <name> [branch]'
    return 2
  fi

  local name=$1
  local branch=${2:-agent/$1}
  local checkout common_dir main_root worktrees target ref

  if [[ ! "$name" =~ '^[A-Za-z0-9][A-Za-z0-9._-]*$' ]]; then
    print -u2 'Worktree name must start with a letter or digit and contain only letters, digits, dot, underscore, or hyphen.'
    return 2
  fi

  checkout=$(command git -C "$PWD" rev-parse --show-toplevel 2>/dev/null) || {
    print -u2 'cwt must be run from ChessRoot or one of its worktrees.'
    return 1
  }
  common_dir=$(command git -C "$checkout" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || {
    print -u2 'Could not locate the main ChessRoot repository.'
    return 1
  }
  main_root=${common_dir:h}

  if [[ ! -f "$main_root/package.json" ]] ||
    ! command grep -Eq '"name"[[:space:]]*:[[:space:]]*"chessroot"' "$main_root/package.json"; then
    print -u2 'cwt must be run from ChessRoot or one of its worktrees.'
    return 1
  fi

  if ! command git check-ref-format --branch "$branch" >/dev/null 2>&1; then
    print -u2 'Invalid Git branch name.'
    return 2
  fi

  worktrees="$main_root/.worktrees"
  target="$worktrees/$name"
  if [[ -L "$worktrees" ]]; then
    print -u2 'Refusing to use a symlink as the .worktrees directory.'
    return 1
  fi
  if ! command git -C "$main_root" check-ignore -q "$target"; then
    print -u2 'The worktree path is not ignored by Git; refusing to create it.'
    return 1
  fi
  if [[ -e "$target" || -L "$target" ]]; then
    print -u2 "Worktree path already exists: $target"
    return 1
  fi

  while IFS= read -r ref; do
    if [[ "$ref" == "$branch" || "$ref" == */"$branch" ]]; then
      print -u2 "Branch already exists: $branch"
      return 1
    fi
  done < <(command git -C "$main_root" for-each-ref --format='%(refname:short)' refs/heads refs/remotes)

  if ! command git -C "$main_root" worktree add "$target" -b "$branch" >/dev/null; then
    print -u2 'Could not create the worktree.'
    return 1
  fi

  if ! (cd "$target" && command yarn install --immutable); then
    print -u2 'Dependency installation failed; removing the new worktree.'
    if command git -C "$main_root" worktree remove "$target"; then
      command git -C "$main_root" branch -D "$branch" >/dev/null 2>&1
    else
      print -u2 "Could not remove it automatically. Inspect and remove it with: git worktree remove '$target'"
    fi
    return 1
  fi

  print -r -- "$target"
}

if [[ "$ZSH_EVAL_CONTEXT" != *:file ]]; then
  cwt "$@"
fi
