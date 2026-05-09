#!/bin/sh
set -e

# Map service names to compiled entry points (or "next" for the frontend).
SERVICE="${1:-server}"

case "$SERVICE" in
  next)
    # Next.js frontend: no migrations needed, start the production server.
    echo "Starting Next.js frontend (port 3000)..."
    exec node_modules/.bin/next start
    ;;
  server|worker|worker-main)
    echo "Running database migrations..."
    node dist/db/migrate.js

    case "$SERVICE" in
      server)      ENTRY="server" ;;
      worker)      ENTRY="worker-main" ;;
      worker-main) ENTRY="worker-main" ;;
    esac

    echo "Starting ${ENTRY}..."
    exec node "dist/${ENTRY}.js"
    ;;
  *)
    echo "Unknown service: ${SERVICE}"
    echo "Valid values: server | worker | worker-main | next"
    exit 1
    ;;
esac
