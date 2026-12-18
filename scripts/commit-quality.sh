#!/usr/bin/env bash
# Commit quality checks shared by git hooks and CI.
#
# Rules:
#   - Reject empty commits and commits that only change generated/lock files.
#   - Reject merge commits.
#   - Require a descriptive commit message.
#
# Usage:
#   scripts/commit-quality.sh --staged
#   scripts/commit-quality.sh --message-file <path>
#   scripts/commit-quality.sh --commit <rev>

set -euo pipefail

usage() {
  cat <<'EOF'
Usage:
  commit-quality.sh --staged
  commit-quality.sh --message-file <path>
  commit-quality.sh --commit <rev>
EOF
}

repo_root="$(git rev-parse --show-toplevel 2>/dev/null || true)"
if [ -z "$repo_root" ]; then
  echo "Commit quality: must be run inside a git repository." >&2
  exit 2
fi
cd "$repo_root"

# Paths that never count toward the quality change requirement.
is_generated_path() {
  local path="$1"
  path="${path#./}"

  case "$path" in
    node_modules|node_modules/*|*/node_modules/*) return 0 ;;
    .soroban|.soroban/*|*/.soroban/*) return 0 ;;
    dist|dist/*|*/dist/*|build|build/*|*/build/*|target|target/*|*/target/*) return 0 ;;
    .out|.out/*|*/.out/*|coverage|coverage/*|*/coverage/*) return 0 ;;
    .next|.next/*|*/.next/*|.vercel|.vercel/*|*/.vercel/*) return 0 ;;
    __snapshots__/*|*/__snapshots__/*|snapshots/*|*/snapshots/*|test_snapshots/*|*/test_snapshots/*) return 0 ;;
    *.snap) return 0 ;;
  esac

  case "${path##*/}" in
    package-lock.json|npm-shrinkwrap.json|yarn.lock|pnpm-lock.yaml|bun.lock|bun.lockb|Cargo.lock|Gemfile.lock|poetry.lock|composer.lock|Pipfile.lock|uv.lock) return 0 ;;
  esac

  return 1
}

is_generic_message() {
  case "$1" in
    fix|fixes|fixed|update|updates|updated|wip|changes|change|test|tests|tmp|temp|commit|commits|stuff|misc|minor|tweak|tweaks|edits|edit|oops|final|done|initial|init|asdf|foo|bar|merge|testing) return 0 ;;
    fix\ bug|fix\ bugs|fix\ issue|fix\ issues|update\ code|update\ files|update\ stuff|minor\ changes|small\ changes|some\ changes|test\ commit|tmp\ commit|wip\ commit|initial\ commit|first\ commit) return 0 ;;
    *) return 1 ;;
  esac
}

# Reads the commit message from stdin and validates it.
validate_commit_message() {
  local label="${1:-commit message}"
  local raw subject normalized len remainder remainder_lower

  raw="$(git stripspace)"
  if [ -z "$raw" ]; then
    echo "Commit quality: $label is empty. Write a descriptive commit message." >&2
    return 1
  fi

  subject="${raw%%$'\n'*}"
  subject="$(printf '%s' "$subject" | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//')"

  if [ -z "$subject" ]; then
    echo "Commit quality: $label has no subject line." >&2
    return 1
  fi

  if ! printf '%s' "$subject" | grep -q '[[:alnum:]]'; then
    echo "Commit quality: message subject must contain words: '$subject'" >&2
    return 1
  fi

  normalized="$(printf '%s' "$subject" | tr '[:upper:]' '[:lower:]' | sed -E 's/[[:space:]]+/ /g; s/[.!?,;:]+$//')"

  if is_generic_message "$normalized"; then
    echo "Commit quality: generic message '$subject' is not allowed. Describe what changed." >&2
    return 1
  fi

  case "$normalized" in
    wip\ *|wip-*|wip:*|\[wip\]*|fixup!*|squash!*|amend!*)
      echo "Commit quality: work-in-progress/fixup message '$subject' is not allowed." >&2
      return 1
      ;;
    merge\ *|merge:*)
      echo "Commit quality: merge commit messages are not allowed: '$subject'" >&2
      return 1
      ;;
  esac

  len="${#subject}"
  if [ "$len" -lt 8 ]; then
    echo "Commit quality: message subject is too short ($len chars, minimum 8): '$subject'" >&2
    return 1
  fi

  # A conventional-commit prefix still needs a meaningful description after it.
  if printf '%s' "$normalized" | grep -Eq '^[a-z]+(\([^)]+\))?!?:[[:space:]]+'; then
    remainder="$(printf '%s' "$subject" | sed -E 's/^[A-Za-z]+(\([^)]*\))?!?:[[:space:]]+//')"
    remainder_lower="$(printf '%s' "$remainder" | tr '[:upper:]' '[:lower:]' | sed -E 's/[[:space:]]+/ /g; s/[.!?,;:]+$//')"
    if [ -z "$remainder_lower" ] || [ "${#remainder_lower}" -lt 4 ] || is_generic_message "$remainder_lower"; then
      echo "Commit quality: message '$subject' needs a descriptive subject after the type prefix." >&2
      return 1
    fi
  fi

  return 0
}

validate_file_list() {
  local label="$1"
  local files="$2"
  local path total=0 meaningful=0

  if [ -z "$files" ]; then
    echo "Commit quality: $label contain no changes (empty commits are rejected)." >&2
    return 1
  fi

  while IFS= read -r path; do
    [ -n "$path" ] || continue
    total=$((total + 1))
    if ! is_generated_path "$path"; then
      meaningful=$((meaningful + 1))
    fi
  done <<< "$files"

  if [ "$meaningful" -eq 0 ]; then
    echo "Commit quality: $label only touch generated/lock files (${total} file(s)); at least one non-generated file must change." >&2
    echo "  changed: $(printf '%s' "$files" | tr '\n' ' ')" >&2
    return 1
  fi
  return 0
}

check_staged() {
  if git rev-parse -q --verify MERGE_HEAD >/dev/null 2>&1; then
    echo "Commit quality: merge commits are not allowed. Resolve without creating a merge commit." >&2
    return 1
  fi

  local files
  files="$(git diff --cached --name-only --no-renames --diff-filter=ACMRDTUXB --)"
  validate_file_list "staged changes" "$files"
}

check_message_file() {
  local file="$1"
  if [ ! -f "$file" ]; then
    echo "Commit quality: message file not found: $file" >&2
    return 1
  fi

  if git rev-parse -q --verify MERGE_HEAD >/dev/null 2>&1; then
    echo "Commit quality: merge commits are not allowed." >&2
    return 1
  fi

  local cleaned
  cleaned="$(sed -e '/^# ------------------------ >8 ------------------------/,$d' "$file" | git stripspace --strip-comments)"
  if [ -z "$cleaned" ]; then
    echo "Commit quality: commit message is empty. Write a descriptive commit message." >&2
    return 1
  fi

  printf '%s\n' "$cleaned" | validate_commit_message "commit message"
}

validate_commit() {
  local ref="$1"
  local sha short rev_line parent_count msg files

  if ! sha="$(git rev-parse --verify "${ref}^{commit}" 2>/dev/null)"; then
    echo "Commit quality: cannot resolve commit '$ref'." >&2
    return 1
  fi

  short="$(git rev-parse --short "$sha")"
  rev_line="$(git rev-list --parents -n 1 "$sha")"
  parent_count="$(printf '%s\n' "$rev_line" | wc -w | tr -d '[:space:]')"
  parent_count=$((parent_count - 1))
  if [ "$parent_count" -gt 1 ]; then
    echo "Commit quality: $short is a merge commit; merge commits are not allowed or counted." >&2
    return 1
  fi

  msg="$(git log -1 --format=%B "$sha")"
  if ! printf '%s\n' "$msg" | validate_commit_message "commit $short message"; then
    return 1
  fi

  files="$(git diff-tree --root --no-commit-id -r --name-only --no-renames --diff-filter=ACMRDTUXB "$sha" --)"
  if ! validate_file_list "commit $short changes" "$files"; then
    return 1
  fi

  echo "Commit quality OK: $short $(printf '%s' "$msg" | head -n 1)"
  return 0
}

if [ "$#" -lt 1 ]; then
  usage >&2
  exit 2
fi

case "$1" in
  --staged)
    if [ "$#" -ne 1 ]; then
      usage >&2
      exit 2
    fi
    check_staged
    ;;
  --message-file)
    if [ "$#" -ne 2 ]; then
      usage >&2
      exit 2
    fi
    check_message_file "$2"
    ;;
  --commit)
    if [ "$#" -ne 2 ]; then
      usage >&2
      exit 2
    fi
    validate_commit "$2"
    ;;
  -h|--help)
    usage
    exit 0
    ;;
  *)
    usage >&2
    exit 2
    ;;
esac
