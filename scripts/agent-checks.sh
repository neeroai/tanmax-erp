#!/bin/sh
# Scoped checks for agent runs (grok-task.sh calls this instead of the root scripts).
# Carbon's root `turbo run typecheck` runs every package in parallel and was killed for memory
# on a 16 GB Mac (exit 137, 2026-11-27); apps/erp alone fits single-threaded (85 s, 4.6 GB).
# Typechecks, one at a time, every workspace package with a change against HEAD (tracked or new).
# deuda: dependents of a changed package are not typechecked unless listed in ALWAYS; exit = CI on this branch.
set -e
ALWAYS="${AGENT_CHECKS_ALWAYS:-}"
changed=$(git status --porcelain --untracked-files=all | sed -E 's/^.. //; s/.* -> //' |
  sed -nE 's#^((apps|packages)/[^/]+)/.*#\1#p' | sort -u)
rc=0
for pkg in $(printf '%s\n%s\n' "$changed" "$ALWAYS" | tr ' ' '\n' | sort -u); do
  [ -f "$pkg/package.json" ] && grep -q '"typecheck"' "$pkg/package.json" || continue
  case "$pkg" in
    apps/erp|apps/mes) flags="--singleThreaded --checkers 1" ;;
    *) flags="" ;;
  esac
  echo "== typecheck $pkg"
  # shellcheck disable=SC2086
  pnpm --silent --dir "$pkg" run typecheck $flags || rc=1
done
exit $rc
