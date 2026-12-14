#!/bin/bash
# Curl-free healthcheck: HTTP/1.0 over bash /dev/tcp to 127.0.0.1:8080.
# Usage: healthcheck.sh [path] [want] [header]
#   path   default: ${SYSTEM_ROOTURIPATH:-}/api/v1/info/status
#   want   default: UP (fixed-string match against the response body);
#          prefix with '!' to negate; empty string checks the status line only
#   header optional extra request header line, e.g. "Authorization: Bearer ..."
# Exit: 0 = acceptable status line (200, or 2xx/3xx when negated) and body match
#       1 = anything else (connect/read failure, bad status, body mismatch)
# 127.0.0.1 is literal on purpose: bash /dev/tcp does not fall back from ::1 to IPv4.

path="${1:-${SYSTEM_ROOTURIPATH:-}/api/v1/info/status}"
case "$path" in
  /*) ;;
  *) path="/$path" ;;
esac

want="${2-UP}"
header="${3:-}"
negate=0
case "$want" in
  '!'*)
    negate=1
    want="${want#!}"
    ;;
esac

# execfail: a failed exec redirection must return 1, not kill the shell
# with bash's own (also 1, but uncontrolled) exit.
shopt -s execfail
{ exec 3<>/dev/tcp/127.0.0.1/8080; } 2>/dev/null || { shopt -u execfail; exit 1; }
shopt -u execfail

{
  printf 'GET %s HTTP/1.0\r\nHost: 127.0.0.1\r\nConnection: close\r\n' "$path"
  [ -n "$header" ] && printf '%s\r\n' "$header"
  printf '\r\n'
} >&3

IFS= read -r status <&3 || { exec 3>&-; exit 1; }
status="${status%$'\r'}"
if [ "$negate" -eq 1 ]; then
  case "$status" in
    *' 2'* | *' 3'*) ;;
    *) exec 3>&-; exit 1 ;;
  esac
else
  case "$status" in
    *' 200 '*) ;;
    *) exec 3>&-; exit 1 ;;
  esac
fi

[ -z "$want" ] && exit 0

# Consume headers up to the blank line; the rest is the body.
while IFS= read -r line <&3; do
  [ -z "${line%$'\r'}" ] && break
done
body="$(cat <&3)"
exec 3>&-

found=1
case "$body" in
  *"$want"*) found=0 ;;
esac

if [ "$negate" -eq 1 ]; then
  [ "$found" -eq 1 ] && exit 0
  exit 1
fi
exit "$found"
