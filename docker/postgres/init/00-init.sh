#!/bin/sh
# Docker entrypoint hook: runs once when the Postgres volume is first created.
# Passwords come from the compose environment (docker/.env, gitignored).
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v owner_password="$BUILDORA_OWNER_PASSWORD" \
  -v app_password="$BUILDORA_APP_PASSWORD" \
  -v system_password="$BUILDORA_SYSTEM_PASSWORD" \
  -f /docker-entrypoint-initdb.d/sql/01-roles-and-databases.sql
