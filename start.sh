#!/bin/sh
# Starts the app. With LITESTREAM_ENABLED=true (set on hosts whose disk is wiped
# on every restart) the database is first restored from B2 if it is missing, then
# the app runs under Litestream, which keeps replicating it until shutdown.
set -e
mkdir -p /app/assets
APP="uvicorn app.api:app --host 0.0.0.0 --port ${PORT:-8000}"

ENABLED=$(echo "$LITESTREAM_ENABLED" | tr '[:upper:]' '[:lower:]')
case "$ENABLED" in 1|true|yes|on) ENABLED=true ;; *) ENABLED=false ;; esac

if [ "$ENABLED" != "true" ]; then
  echo "DATABASE BACKUP IS OFF: LITESTREAM_ENABLED is not set to true, so accounts are lost on every restart on a host with a temporary disk."
elif [ -z "$B2_BUCKET_NAME" ] || [ -z "$B2_KEY_ID" ] || [ -z "$B2_APPLICATION_KEY" ] || [ -z "$B2_ENDPOINT" ]; then
  echo "DATABASE BACKUP IS OFF: LITESTREAM_ENABLED is true but one of the B2_* settings is missing."
fi

if [ "$ENABLED" = "true" ] && [ -n "$B2_BUCKET_NAME" ] && [ -n "$B2_KEY_ID" ] && [ -n "$B2_APPLICATION_KEY" ] && [ -n "$B2_ENDPOINT" ]; then
  export LS_BUCKET="$B2_BUCKET_NAME" LS_KEY_ID="$B2_KEY_ID" LS_SECRET="$B2_APPLICATION_KEY"
  export LS_ENDPOINT="$B2_ENDPOINT" LS_PATH="${LITESTREAM_PATH:-litestream/jobs.db}"
  # B2 endpoints look like https://s3.us-west-004.backblazeb2.com; the region is the second label
  export LS_REGION="${LITESTREAM_REGION:-$(echo "$B2_ENDPOINT" | sed -E 's#^https?://s3\.([^.]+)\..*#\1#')}"
  echo "Restoring the database from $LS_BUCKET/$LS_PATH if it exists..."
  litestream restore -if-db-not-exists -if-replica-exists -config /app/litestream.yml /app/assets/jobs.db
  exec litestream replicate -config /app/litestream.yml -exec "$APP"
fi

exec $APP
