// The lifecycle brief, shared by both SessionStart hooks: session-brief.js (plugin) and session-start.js (npm installs).
// The search commands are copies of the ones in skills/documentation-lifecycle/SKILL.md; search-recipe-138.test.ts
// keeps them equal and runs them.

const RANKED_BASH = String.raw`grep -rioE 'word1|word2|word3' .documentation --include='*.md' --exclude-dir=archive --exclude-dir=reports --exclude-dir=drafts --exclude=INDEX.md --exclude=REGISTRY.md | awk -F: '{c[$1]++; if(!s[$1,tolower($2)]++)w[$1]++} END{for(f in c)print w[f],c[f],f}' | sort -k1,1nr -k2,2nr -k3 | head -20`;

const RANKED_POWERSHELL = String.raw`Get-ChildItem .documentation -Recurse -Filter *.md |
  Where-Object FullName -CNotMatch '[\\/]\.documentation[\\/](.+[\\/])?((archive|reports|drafts)[\\/]|(INDEX|REGISTRY)\.md$)' |
  Select-String 'word1|word2|word3' -AllMatches | Group-Object Path |
  ForEach-Object { $m = @($_.Group.Matches.Value.ToLower()); [pscustomobject]@{ W = @($m | Sort-Object -Unique).Count; H = $m.Count; P = Resolve-Path -LiteralPath $_.Name -Relative } } |
  Sort-Object W, H -Descending | Select-Object -First 20 | ForEach-Object { "$($_.W) $($_.H) $($_.P)" }`;

const render_block = (lang, command) => ['```' + lang, ...command.split('\n'), '```'].join('\n');

// On Windows the shell may be Git Bash or PowerShell, so both are given there.
const render_commands = (platform) =>
  [render_block('bash', RANKED_BASH), ...(platform === 'win32' ? [render_block('powershell', RANKED_POWERSHELL)] : [])].join('\n');

// Stated as facts, not instructions. Imperative text injected into context can
// trip Claude's prompt-injection defenses; a description of how the repo works
// does not.
export const build_brief = (platform = process.platform) => `This project's documentation is managed by hit-em-with-the-docs (hewtd), under \`.documentation/\`, organized into domains (security, api, database, …).

How the tree works:
- \`INDEX.md\` and \`REGISTRY.md\` are **generated artifacts**, rebuilt from the documents on disk. Hand-edits to them are overwritten by the next \`hewtd index\`. To change what an index lists, change the documents.
- New docs are registered with \`hewtd integrate <file>\`, which classifies them into a domain and adds the frontmatter. Markdown created outside \`.documentation/\` is not indexed, link-checked, or validated.
- Docs are **never deleted**. \`hewtd archive <file>\` retires one: it moves the file under \`archive/\` (keeping git history), stamps \`archived_from\` so \`hewtd unarchive\` restores it exactly, and refuses if active docs still link to it. hewtd's own source contains no delete calls anywhere.
- \`status: deprecated\` flags intent but leaves a doc live and indexed; \`hewtd archive\` is the step that actually retires it.
- **Anything under an \`archive/\` folder is historical, at any depth.** It is excluded from every scan — not indexed, not audited, not link-checked, not validated. It can be *referenced* (links into it still resolve), but it is **never evidence of current behavior**: it is what the docs used to say. Do not cite it as how the system works today, and do not edit it. \`hewtd unarchive <file>\` restores it to active first.
- \`hewtd maintain\` regenerates indexes, syncs metadata, and checks links. \`hewtd audit\` reports drift and policy violations.
- **Finding a doc.** A connected docs search tool (such as \`search_hybrid\`) comes first. Without one, this ranks live docs by how many of 2 to 4 distinctive words they contain (read the top few):
${render_commands(platform)}
  Frontmatter filters and traps: the \`documentation-lifecycle\` skill.
- **Operational knowledge lives in the knowledge base**, \`.documentation/knowledge-base/\` by default: incidents (\`incidents/YYYY-MM-DD-<slug>/narrative.md\` + \`facts.md\`), atomic facts (\`facts/<id>.md\`), and \`symptoms:\` blocks on playbooks that map alerts and error patterns to the facts they cite. Incidents and facts go there rather than into domain docs; templates are in the package's \`templates/knowledge-base/\`, and the \`documentation-lifecycle\` skill describes the flow.
- **Gotchas are knowledge-base facts.** When a command or approach fails in a non-obvious way and a working fix is found, the failure and the fix are recorded as a fact under the vault's \`facts/\` folder (default \`.documentation/knowledge-base/facts/\`, template \`fact.template.md\`), tagged \`gotcha\`, with an \`## Instead\` section and a \`verify_command\` where one is possible, and committed before the PR merges. Typos and simple wrong paths are not gotchas.

A PreToolUse hook enforces the two destructive cases: editing a generated index, and deleting a doc under \`.documentation/\`. Both are denied. Run \`/hit-em-with-the-docs:help\` for the full command surface.`;
