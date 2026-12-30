#!/usr/bin/env node
// hit-em-with-the-docs SessionStart hook: the update check, run per the configured policy (nudge / auto / off).
//
// npm installs register only this hook, so there it also delivers the lifecycle brief (#138). With the plugin,
// session-brief.js does that, so this stays quiet about it: a session gets the brief once.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { runSessionStart } from "@theglitchking/claude-plugin-runtime";
import { build_brief } from "./brief.js";

const PLUGIN_NAME = "hit-em-with-the-docs";
const project_root = process.env.CLAUDE_PROJECT_DIR || process.cwd();

function load_enabled_plugins(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8")).enabledPlugins ?? {};
  } catch {
    return {}; // missing or unreadable settings enable nothing
  }
}

// Later files win, as in Claude Code: user, then project, then local.
function is_plugin_enabled() {
  const enabled = Object.assign({}, ...[
    join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "settings.json"),
    join(project_root, ".claude", "settings.json"),
    join(project_root, ".claude", "settings.local.json"),
  ].map(load_enabled_plugins));
  return Object.entries(enabled).some(([name, on]) => name.startsWith(`${PLUGIN_NAME}@`) && on === true);
}

function add_brief(response) {
  const output = JSON.parse(response);
  const hook_output = output.hookSpecificOutput;
  hook_output.additionalContext = [hook_output.additionalContext, build_brief()].filter(Boolean).join("\n\n");
  return JSON.stringify(output) + "\n";
}

if (!process.env.CLAUDE_PLUGIN_ROOT && existsSync(join(project_root, ".documentation")) && !is_plugin_enabled()) {
  // The runtime writes one JSON response and has no way to append to it, and a hook may print only one.
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk, ...rest) => {
    let response = chunk;
    try {
      response = add_brief(chunk);
    } catch {
      // not the response we know: pass it through, the update check matters more than the brief
    }
    return write(response, ...rest);
  };
}

await runSessionStart({
  packageName: "@theglitchking/hit-em-with-the-docs",
  pluginName: PLUGIN_NAME,
  configFile: "hit-em-with-the-docs.json",
});
