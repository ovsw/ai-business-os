#!/usr/bin/env bash
# Lists Tuff releases newer than the newest one recorded in magoris/FORK.md.
# Read-only: it only reads FORK.md and Tuff's public release list (through gh).
#
#   magoris/scripts/tuff-releases-check.sh [path/to/FORK.md]
#
# Exit 0: nothing new. Exit 1: at least one new release (listed on stdout),
# to be looked at as in FORK.md, "Tuff's later releases". Exit 2: it could not
# tell (FORK.md unreadable, gh missing or failing).
set -euo pipefail

fork="${1:-$(dirname "$0")/../FORK.md}"
[ -r "$fork" ] || { echo "can't read $fork" >&2; exit 2; }
command -v gh >/dev/null || { echo "gh is not installed" >&2; exit 2; }

# Tuff's repo, from the link in FORK.md's first lines.
repo=$(grep -om1 'https://github.com/[A-Za-z0-9_.-]*/tuff' "$fork" | sed 's|https://github.com/||') \
  || { echo "no Tuff repo link in $fork" >&2; exit 2; }

# The newest release recorded: "### 1.2.0 (looked at ...)" headings, or the
# release Magoris started from ("starts from [Tuff](...) 1.1.0").
newest=$( {
  # "|| true": a form that is not in the file is not an error; an empty result is caught below.
  grep -oE '^### [0-9]+\.[0-9]+\.[0-9]+ ' "$fork" | awk '{print $2}' || true
  grep -oE 'starts from \[Tuff\]\([^)]*\) [0-9]+\.[0-9]+\.[0-9]+' "$fork" | awk '{print $NF}' || true
} | sort -V | tail -1 )
[ -n "$newest" ] || { echo "no Tuff version found in $fork" >&2; exit 2; }

releases=$(gh release list --repo "$repo" --limit 100 --exclude-drafts \
  --json tagName,publishedAt,isPrerelease \
  --jq '.[] | select(.isPrerelease | not) | "\(.tagName)\t\(.publishedAt[0:10])"') \
  || { echo "gh could not list $repo's releases" >&2; exit 2; }

new=""
while IFS=$'\t' read -r tag date; do
  [ -n "$tag" ] || continue
  v="${tag#v}"
  [[ "$v" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || continue
  if [ "$v" != "$newest" ] && [ "$(printf '%s\n%s\n' "$newest" "$v" | sort -V | tail -1)" = "$v" ]; then
    new+="$v	$date	https://github.com/$repo/releases/tag/$tag"$'\n'
  fi
done <<< "$releases"

if [ -z "$new" ]; then
  echo "No Tuff release newer than $newest."
  exit 0
fi
echo "Tuff releases newer than $newest, not yet looked at:"
printf '%s' "$new" | sort -V
exit 1
