#!/usr/bin/env bash
# Prints the next release tag (vMAJOR.MINOR.PATCH) from the newest release tag in the repository. See docs/releases.md.
# Usage: scripts/next-version.sh <patch|minor|major|vX.Y.Z>
#   patch / minor / major  bump the newest tag (v0.0.0 when there is none)
#   vX.Y.Z (or X.Y.Z)      use exactly this version; it must be newer than the newest tag
set -euo pipefail
die() { echo "next-version: $*" >&2; exit 1; }
ARG="${1:?usage: scripts/next-version.sh <patch|minor|major|vX.Y.Z>}"

latest="$(git tag --list 'v[0-9]*' | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -n 1 || true)"
latest="${latest:-v0.0.0}"
IFS=. read -r major minor patch <<<"${latest#v}"

case "$ARG" in
  patch) next="v$major.$minor.$((patch + 1))" ;;
  minor) next="v$major.$((minor + 1)).0" ;;
  major) next="v$((major + 1)).0.0" ;;
  *)
    next="v${ARG#v}"
    [[ "$next" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "'$ARG' is not patch, minor, major or a version like v1.2.3"
    [ "$latest" = "v0.0.0" ] && [ "$next" = "v0.0.0" ] && die "v0.0.0 is not a release"
    [ "$(printf '%s\n%s\n' "$latest" "$next" | sort -V | tail -n 1)" = "$next" ] && [ "$next" != "$latest" ] ||
      die "$next is not newer than the latest release $latest"
    ;;
esac

git rev-parse -q --verify "refs/tags/$next" >/dev/null && die "tag $next already exists"
echo "$next"
