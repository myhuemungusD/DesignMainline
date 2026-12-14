#!/bin/bash
# Vercel "Ignored Build Step": exit 0 = skip this deployment, exit 1 = build it.
# Deploy only when published site files changed (not docs, uploads/, scraps/, scripts/, zips), never for bot
# branches, and previews only for pull requests.
set -u
ref="${VERCEL_GIT_COMMIT_REF:-}"
author="${VERCEL_GIT_COMMIT_AUTHOR_LOGIN:-}"
case "$ref" in dependabot/*|renovate/*|release-please--*) echo "Skip: bot branch $ref"; exit 0;; esac
case "$author" in *'[bot]') echo "Skip: bot author $author"; exit 0;; esac
# Everything is the site except what .vercelignore keeps out of it (plus repo tooling).
site=(. ':(exclude)uploads' ':(exclude)scraps' ':(exclude)scripts' ':(exclude)*.md' ':(exclude)*.zip' ':(exclude).github')
if [ "${VERCEL_ENV:-}" = "preview" ]; then
  # Vercel leaves VERCEL_GIT_PULL_REQUEST_ID empty for every push to a branch that was pushed before its pull request
  # was opened, so also ask GitHub: an open pull request's head commit is listed under refs/pull/<n>/head.
  if [ -z "${VERCEL_GIT_PULL_REQUEST_ID:-}" ] && ! git ls-remote origin 'refs/pull/*/head' 2>/dev/null | awk -v h="$(git rev-parse HEAD)" '$1 == h { found = 1 } END { exit !found }'; then
    echo "Skip: preview for a branch without an open pull request"; exit 0
  fi
  # Compare a PR preview with main, so a PR opened after its first push (that push was skipped) still gets a preview.
  git fetch --quiet --depth=200 origin main 2>/dev/null || true
  main_sha="$(git rev-parse --quiet --verify 'FETCH_HEAD^{commit}' 2>/dev/null || true)"
  base=""
  [ -n "$main_sha" ] && base="$(git merge-base HEAD "$main_sha" 2>/dev/null || true)"
  if [ -z "$base" ]; then echo "Build: cannot find where this branch left main"; exit 1; fi
  if git diff --quiet "$base" HEAD -- "${site[@]}"; then echo "Skip: no site changes since main ($base)"; exit 0; fi
  echo "Build: site files changed since main ($base)"; exit 1
fi
base="${VERCEL_GIT_PREVIOUS_SHA:-}"
if [ -n "$base" ] && ! git cat-file -e "$base^{commit}" 2>/dev/null; then
  git fetch --quiet --depth=100 origin "$ref" 2>/dev/null || true
  git cat-file -e "$base^{commit}" 2>/dev/null || base=""
fi
[ -z "$base" ] && base="HEAD^"
if ! git rev-parse --quiet --verify "$base" >/dev/null; then echo "Build: no base commit to compare with"; exit 1; fi
if git diff --quiet "$base" HEAD -- "${site[@]}"; then echo "Skip: no site changes since $base"; exit 0; fi
echo "Build: site files changed since $base"; exit 1
