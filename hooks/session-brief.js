#!/usr/bin/env node
// hit-em-with-the-docs SessionStart hook — the lifecycle brief.
//
// A separate hook from session-start.js on purpose: the plugin runtime owns
// stdout for that one (it always emits exactly one SessionStart response for
// the update check, and offers no way to append to it). Claude Code runs every
// registered SessionStart hook and merges their context, so this stays
// decoupled from the runtime instead of monkey-patching it.
//
// Emits nothing at all outside a hewtd-managed project.
//
// This exists because the policy used to live only in the README and in an
// orphaned template that was never installed: an agent that had never heard of
// hewtd would `rm` a stale doc, hand-edit a generated INDEX.md, or invent its
// own `docs/` folder. The PreToolUse guard now denies the destructive half of
// that; this is what stops the agent walking into the guard in the first place.

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { build_brief } from './brief.js';

const projectRoot = process.env.CLAUDE_PROJECT_DIR || process.cwd();

// Not a hewtd project → say nothing. This hook runs in every session the
// plugin is installed in, most of which have no documentation tree.
if (!existsSync(resolve(projectRoot, '.documentation'))) {
  process.exit(0);
}

process.stdout.write(
  JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext: build_brief(),
    },
  }) + '\n'
);
