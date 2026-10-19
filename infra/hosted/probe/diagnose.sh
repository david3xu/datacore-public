#!/usr/bin/env bash
# One-off diagnostic for the database-visibility failure documented in
# entrypoint.sh. Not part of the probe's normal contract; run manually,
# temporarily, against the same server. Every external call is wrapped in a
# hard `timeout` -- PGCONNECT_TIMEOUT only bounds the libpq connection phase,
# not DNS resolution, and an earlier version of this script had no bound on
# `getent` at all and hung with zero output until the job's own
# replicaTimeout killed it.
#
# This revision tests a specific, mundane alternative to the "stale gateway
# index" hypothesis the prior run pointed at: a quoting or whitespace
# artifact in how the scratch connection string is constructed via sed
# substitution on the admin URL. Two independent checks, neither sharing
# code with entrypoint.sh's own URI-building:
#   1. Parse the admin URL with pure bash parameter expansion (no sed, no
#      regex) into host/port/user/password, then connect to the scratch
#      database via psql's -h/-p/-U/-d flags with the database name as a
#      cleanly separate shell argument, never interpolated into a URI string.
#   2. Print the raw admin URL, redacted, wrapped in explicit delimiters plus
#      its byte length, so trailing whitespace or a stray character is
#      visible rather than inferred.
set -uo pipefail

: "${DATACORE_DATABASE_URL:?DATACORE_DATABASE_URL must be set}"
ADMIN_URL="$DATACORE_DATABASE_URL"

# Redacts only the password segment of a postgres:// URI. Verified against
# the exact shape this session's actual URLs use before being trusted with
# a real credential -- the redaction mistake earlier this session was in a
# throwaway bash one-liner, not in committed code, but the lesson applies
# here regardless: prove the redaction is correct before using it on a real
# secret, don't assume it.
redact() {
  echo "$1" | sed -E 's#(postgres://[^:]+:)[^@]+(@)#\1REDACTED\2#'
}

echo "=== check A: raw admin URL, delimited, length-counted ==="
echo "RAW_URL_BYTE_LENGTH=${#ADMIN_URL}"
echo ">>>DELIM_START>>>$(redact "$ADMIN_URL")<<<DELIM_END<<<"

echo "=== check A continued: byte dump of the redacted URL (catches invisible characters) ==="
redact "$ADMIN_URL" | od -c | head -20

SERVER_URL=$(echo "$ADMIN_URL" | sed -E 's#(/[^/?]+)(\?.*)?$#/postgres\2#')
SCRATCH_DB="diag_$(date -u +%Y%m%dT%H%M%S)_${RANDOM}"
SCRATCH_URL=$(echo "$ADMIN_URL" | sed -E "s#(/[^/?]+)(\?.*)?\$#/${SCRATCH_DB}\2#")

echo "=== scratch database name: >>>${SCRATCH_DB}<<< (byte length ${#SCRATCH_DB}) ==="
echo "=== scratch URL, delimited: >>>$(redact "$SCRATCH_URL")<<< ==="

echo "=== creating scratch database, 10s bound ==="
timeout 10 env PGSSLROOTCERT=system psql "$SERVER_URL" -v ON_ERROR_STOP=1 -c "CREATE DATABASE ${SCRATCH_DB};"
echo "create exit: $?"

echo "=== check B: connect via the constructed URI (entrypoint.sh's own method), 10s bound ==="
timeout 10 env PGCONNECT_TIMEOUT=8 PGSSLROOTCERT=system psql "$SCRATCH_URL" -tAc "SELECT 1;"
echo "URI-based connect exit: $?"

echo "=== check C: parse the admin URL with pure bash parameter expansion, independent of sed ==="
proto_stripped="${ADMIN_URL#postgres://}"
userpass="${proto_stripped%%@*}"
hostrest="${proto_stripped#*@}"
PG_USER="${userpass%%:*}"
PG_PASSWORD="${userpass#*:}"
hostport_and_path="${hostrest%%\?*}"
hostport="${hostport_and_path%%/*}"
PG_HOST="${hostport%%:*}"
PG_PORT="${hostport#*:}"
echo "parsed: host=[${PG_HOST}] port=[${PG_PORT}] user=[${PG_USER}] user_byte_length=${#PG_USER} host_byte_length=${#PG_HOST}"

echo "=== check C continued: connect to the SAME scratch database via -h/-p/-U/-d flags, database name never touches a URI string, 10s bound ==="
timeout 10 env PGPASSWORD="$PG_PASSWORD" PGSSLMODE=verify-full PGSSLROOTCERT=system PGCONNECT_TIMEOUT=8 \
  psql -h "$PG_HOST" -p "$PG_PORT" -U "$PG_USER" -d "$SCRATCH_DB" -tAc "SELECT 1;"
echo "flag-based connect exit: $?"

echo "=== cleanup, 10s bound ==="
timeout 10 env PGSSLROOTCERT=system psql "$SERVER_URL" -c "DROP DATABASE IF EXISTS ${SCRATCH_DB} WITH (FORCE);"
echo "cleanup exit: $?"

echo "=== DONE ==="
