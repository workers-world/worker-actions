# shellcheck shell=bash
# Bounded retry for transient GitHub transport failures (git fetch/pull/push, gh reads).
# Auth, missing refs and non-fast-forward fail immediately.

REMOTE_RETRY_MAX_ATTEMPTS="${SYNC_RETRY_MAX_ATTEMPTS:-3}"
REMOTE_RETRY_BACKOFF_SECONDS="${SYNC_RETRY_BACKOFF_SECONDS:-5}"
REMOTE_RETRY_GH_TIMEOUT_SECONDS="${SYNC_RETRY_GH_TIMEOUT_SECONDS:-60}"

is_transient_remote_error() {
  local text="$1"
  if grep -Eiq \
    'authentication failed|permission denied|could not read username|repository not found|non-fast-forward|\[rejected\]|protected branch|returned error: 4[0-9][0-9]|HTTP 4[0-9][0-9]|not possible to fast-forward|couldn.t find remote ref' \
    <<<"$text"; then
    return 1
  fi
  grep -Eiq \
    'GnuTLS|TLS connection was non-properly terminated|TLS handshake timeout|SSL_ERROR_SYSCALL|SSL_read|SSL_connect|SSL connect error|connection reset|connection timed out|operation timed out|i/o timeout|could not resolve host|failed to connect|empty reply from server|recv failure|send failure|remote end hung up|early EOF|unexpected disconnect|unexpected EOF|: EOF$|HTTP/2 stream|returned error: 5[0-9][0-9]|HTTP 5[0-9][0-9]|internal server error|bad gateway|service unavailable|something went wrong while executing your query' \
    <<<"$text"
}

# retry_remote <cmd> [args...]
# On success stdout is passed through untouched; stderr stays on stderr.
retry_remote() {
  local attempt=1 code outf errf err transient
  local -a cmd=("$@")
  if [ "$1" = "gh" ]; then
    cmd=(timeout "$REMOTE_RETRY_GH_TIMEOUT_SECONDS" "$@")
  fi
  outf="$(mktemp)"
  errf="$(mktemp)"
  while true; do
    code=0
    "${cmd[@]}" >"$outf" 2>"$errf" || code=$?
    if [ "$code" -eq 0 ]; then
      cat "$outf"
      cat "$errf" >&2
      rm -f "$outf" "$errf"
      return 0
    fi
    if [ "$1" = "gh" ] && [ "$code" -eq 124 ]; then
      echo "gh $2: operation timed out after ${REMOTE_RETRY_GH_TIMEOUT_SECONDS}s" >>"$errf"
    fi
    err="$(cat "$errf" "$outf")"
    transient=false
    if is_transient_remote_error "$err"; then
      transient=true
    fi
    if [ "$transient" = false ] || [ "$attempt" -ge "$REMOTE_RETRY_MAX_ATTEMPTS" ]; then
      cat "$outf" >&2
      cat "$errf" >&2
      if [ "$transient" = true ]; then
        # Matched by ci.infra.git.transport_transient in tools/lib/ci-selfheal-catalog.json.
        echo "::error::sync-master transient remote error persisted after ${attempt} attempts ($1 $2)" >&2
      fi
      rm -f "$outf" "$errf"
      return "$code"
    fi
    # Keep the raw error out of the log so a later unrelated failure is not rematched.
    echo "::warning::$1 $2 hit a transient remote error (attempt ${attempt}/${REMOTE_RETRY_MAX_ATTEMPTS}); retrying" >&2
    sleep $((attempt * REMOTE_RETRY_BACKOFF_SECONDS))
    attempt=$((attempt + 1))
  done
}
