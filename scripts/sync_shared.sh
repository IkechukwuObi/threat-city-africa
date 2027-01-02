#!/bin/sh
# Copies the shared desk code into each Supabase function, so the site and the functions run the
# same rules: the consistency check, and the agent plan with the supervisor's rules.
# web/lib/consistency.test.ts and web/lib/agents.test.ts fail if a copy drifts.
set -e
cd "$(dirname "$0")/.."
for fn in attack-refresh desk-refresh; do
  cp web/lib/consistency.ts "supabase/functions/$fn/consistency.ts"
  cp web/lib/agents.ts "supabase/functions/$fn/agents.ts"
done
cp web/lib/agents.ts supabase/functions/agent-supervisor/agents.ts
cp web/lib/agents.ts supabase/functions/voice-render/agents.ts
# The voices and the per-case stories they read (Deno needs the .ts on relative imports).
for fn in voice-render helpdesk; do
  sed -E 's#from "\./narrate"#from "./narrate.ts"#' web/lib/voices.ts > "supabase/functions/$fn/voices.ts"
  cp web/lib/narrate.ts "supabase/functions/$fn/narrate.ts"
done
# The City view's briefing lines, so the voice job records them ahead (Deno needs .ts on imports).
for f in city headlines cityVoice types; do
  sed -E 's#from "\./(city|headlines|types)"#from "./\1.ts"#' "web/lib/$f.ts" > "supabase/functions/voice-render/$f.ts"
done
cp web/lib/intel.ts supabase/functions/attack-refresh/intel.ts
cp web/lib/autonomy.ts supabase/functions/attack-refresh/autonomy.ts
cp web/lib/opsdata.ts supabase/functions/agent-supervisor/opsdata.ts
cp web/lib/caseNotes.ts supabase/functions/agent-supervisor/caseNotes.ts
cp web/lib/incidents.ts supabase/functions/desk-refresh/incidents.ts
cp web/lib/labels.ts supabase/functions/desk-refresh/labels.ts
cp web/lib/archive.ts supabase/functions/desk-refresh/archive.ts
cp web/lib/archive.ts supabase/functions/attack-refresh/archive.ts
cp web/lib/archive.ts supabase/functions/helpdesk/archive.ts
mkdir -p supabase/functions/helpdesk
cp web/lib/agents.ts supabase/functions/helpdesk/agents.ts
cp web/lib/opsdata.ts supabase/functions/helpdesk/opsdata.ts
cp web/lib/groqHealth.ts supabase/functions/helpdesk/groqHealth.ts
for fn in attack-refresh desk-refresh voice-render agent-supervisor; do
  cp web/lib/tracing.ts "supabase/functions/$fn/tracing.ts"
done
# Siza's bug hunt and the headline rules it checks the city view with.
for f in types.ts headlines.ts city.ts bughunt.ts; do sed -E 's#from "\./(types|headlines|city)"#from "./\1.ts"#' "web/lib/$f" > "supabase/functions/helpdesk/$f"; done
