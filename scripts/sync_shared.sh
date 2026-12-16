#!/bin/sh
# Copies the desk's consistency check into each Supabase refresh function, so the site and the
# refreshes run the same rules. web/lib/consistency.test.ts fails if a copy drifts.
set -e
cd "$(dirname "$0")/.."
for fn in attack-refresh desk-refresh; do
  cp web/lib/consistency.ts "supabase/functions/$fn/consistency.ts"
done
