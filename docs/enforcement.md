# Lifecycle enforcement (2.8.0+)

hewtd's documentation policy used to be enforced **only at the CLI boundary**.
The archive link guard refuses an unsafe move; `auto: false` prevents
auto-archiving; the frontmatter schema rejects bad metadata. All of that holds
for anyone who calls the CLI.

None of it bound an **agent**. Claude working in a hewtd-managed repo — with no
particular knowledge of hewtd — would happily `rm` a stale doc, hand-edit a
generated `INDEX.md`, or start its own `docs/` folder. The policy lived in the
README, which nothing made it read.

2.8.0 closes that. Three layers, in descending order of strength.

## 1. The guard (enforcement)

A `PreToolUse` hook. It is run **by the harness, not by the model**, so it is the
only mechanism here that is genuinely binding: Claude cannot reason its way past
a denial.

It **denies** exactly two things, both destructive:

| Denied | Why | Instead |
|---|---|---|
| `Write`/`Edit` on a generated `INDEX.md` / `REGISTRY.md` under the docs tree | It is rebuilt from disk on the next run — hand-edits are silently discarded, and hand-curated rows are how [#12](https://github.com/TheGlitchKing/hit-em-with-the-docs/issues/12) went unnoticed for so long | Change the documents, then `hewtd index` |
| `rm` / `git rm` / `unlink` / `shred` of a **published** doc under the docs tree | Irreversible, and hewtd has a reversible alternative. hewtd's own source contains **no delete calls anywhere** | `hewtd archive <file>` |

### What the deletion rule does *not* deny

The rule matches the **operation**, not the text of the command. It asks whether a
docs path is an operand of a deletion the shell will actually run — not whether the
words `rm` and `.documentation/` both appear somewhere in the string. That earlier,
textual test produced a run of false denials ([#21](https://github.com/TheGlitchKing/hit-em-with-the-docs/issues/21),
[#26](https://github.com/TheGlitchKing/hit-em-with-the-docs/issues/26)), including
blocking the filing of the bug report about itself.

So these are allowed:

| Allowed | Why |
|---|---|
| A commit message, issue body, or PR description that quotes a deletion | Heredoc bodies are stripped before matching. A command's *data* is not a command. |
| `rm /tmp/scratch.md && echo .documentation/api/x.md` | The docs path is not an operand of the deletion. |
| `git rm --cached <doc>` | `--cached` unstages and leaves every file on disk. An index operation, not a deletion — and nothing `archive` substitutes for. |
| `rm .documentation/drafts/wip.md`, `rm .documentation/reports/health.md` | `drafts/` is scratch and `reports/` is hewtd's own generated output. Neither is published documentation, and the auditor already exempts both from domain validation. |
| A deletion smuggled through another command's arguments — `find <docs> -exec rm {} +` | A deliberate **miss**. The destructive word must be at command position. |

That last row is the trade this module's header sets out: the cost of a false
positive is far higher than the cost of a miss. A guard that fires on correct
operations is one people learn to route around, and a routed-around guard protects
nothing — in the session behind #26 it fired five times, every underlying operation
was legitimate, and every one proceeded by another route.

It **warns** (allows the call, and tells the model why) on:

- Setting `status: deprecated` — that flags intent but leaves the doc live and
  indexed; `hewtd archive` is the step that retires it.
- Starting a rival `docs/` tree, or dropping a loose doc at the repo root —
  markdown outside `.documentation/` is not indexed, link-checked, or validated.
- `mv`-ing a doc into `archive/` by hand — it skips the `archived_from` stamp,
  so `hewtd unarchive` has nothing to restore from.
- **Editing a doc under an `archive/` folder** — archived content is historical
  (see below). Editing it is not destructive, merely pointless: the change lands
  in a subtree that no scan reads and no index lists.

## The archive policy: referenceable, never concrete

**Anything under an `archive/` folder, at any depth, is excluded from every hewtd
scan** — not indexed, not audited, not link-checked, not metadata-validated,
never counted. It is what the docs *used* to say.

It remains **referenceable**: link-check validates targets by file existence, so
a link from an active doc into the archive still resolves and history stays
reachable. What it is never is **concrete** — it is not evidence of how the system
behaves today, and neither an agent nor a human should cite it as current. If an
archived doc turns out to still be right and still be needed, the answer is
`hewtd unarchive`, not reading it in place.

Before 2.8.0 this only half-held. The ignore glob was anchored at the docs root
(`archive/**`), so `<docs>/archive/` was skipped but `<docs>/features/archive/`
was **still scanned and validated** — while 2.7.1's indexer correctly ignored it.
Retired docs could raise audit errors and stale-metadata warnings for content
nobody was supposed to be reading. The exclusion is now uniform at any depth.

### Two invariants it will not violate

The guard runs in **every session where the plugin is installed**, including
repos that have nothing to do with hewtd. So:

1. **No `.documentation/` tree → it allows everything, instantly and silently.**
2. **Any internal error → it allows the call.** It fails open, unconditionally.
   A guard that blocks your unrelated work because it threw is worse than no
   guard.

The warnings are also deliberately narrow. A `.md` under `src/`, a subpackage
`README.md`, a test fixture, a website's own content — none of them trigger
anything. A noisy guard is a guard people switch off.

### Turning it off

Both rules are opt-out, in `.claude/hit-em-with-the-docs.json`:

```json
{
  "enforcement": {
    "block_index_edits": true,
    "block_doc_deletion": true
  }
}
```

Both default to `true`. Set either to `false` to disable that rule; the other
stays active. This is a decision for the human who owns the repo — not something
an agent should do to get past a denial.

## Outside Claude Code: `hewtd guard --staged` (3.9.0, #131)

The PreToolUse guard only runs inside a plugin session. Scripts, CI, scheduled agents, other editors and a
plain `git rm` bypass it, so the same two rules also run on what is staged, as a line in the pre-commit
block (`hewtd hooks install`; an older block is reported by `hewtd upgrade-check` and upgraded in place):

```
hewtd guard --staged [--hook]
```

- A staged deletion of a `.md` doc under the docs root outside `archive/` is flagged. A rename into
  `archive/` is not, nor a delete plus an add under `archive/` whose `archived_from` names the deleted doc
  (what `hewtd archive` looks like to git when it stamps the file). An unrelated same-named add is a deletion.
- A staged generated INDEX.md or REGISTRY.md that differs from a fresh render of the STAGED tree (the
  working tree is ignored; the generator's date stamp is not compared) is flagged. A doc with no
  `last_updated` shows the render date in its index row, so an index rendered on an earlier day can be
  flagged; run `hewtd index` and stage the result (give such docs `last_updated` to stop it).
- It warns and exits 0 by default. `reconcile.require_guard: true` makes it block: exit 1, or exit 3 with
  `--hook`. The hook line is `hewtd guard --staged --hook || [ $? -ne 3 ] || exit 1`, so an older hewtd that
  has no `guard` command (it exits 1) never blocks a commit; only this command's own block does.
- Config: `reconcile.require_guard` (default `false`) is the blocking switch, beside `reconcile.require_review`.
- `enforcement.block_doc_deletion` and `enforcement.block_index_edits` set to `false` switch the matching
  check off. Each check runs only when a matching file is staged; the index render (a checkout of the staged
  docs tree into a scratch dir) only when an index is staged. An error inside the check warns and exits 0.

## 2. The session brief (awareness)

A second `SessionStart` hook injects a compact description of how the tree works
— generated indexes, `integrate` for new docs, `archive` instead of delete, and
how to find a doc —
**only when the project actually has a `.documentation/` tree**.

It writes no files. It deliberately does *not* create or modify `CLAUDE.md`,
which you almost certainly already have and which is yours.

It is phrased as a description of the repo, not as instructions. (Imperative text
injected into context can trip Claude's prompt-injection defenses; a statement of
fact does not.)

The text lives in `hooks/brief.js`. Who delivers it (3.11.0):

| Installed | Brief | Guard | Skill |
|---|---|---|---|
| Plugin | `session-brief.js` | yes | yes |
| npm package only | `session-start.js`, the one hook the install registers in an existing `.claude/settings.json` | no | yes |
| Both | once, from the plugin | yes | yes |

The npm hook leaves the brief to the plugin when `enabledPlugins` turns it on in your user, project or local settings.
A project that had no `.claude/settings.json` when the package was installed has no hook, so it gets only the skill:
create the file with `{}` in it and run `npm rebuild @theglitchking/hit-em-with-the-docs`.

**No brief in a session?** Check that `.documentation/` exists at the project root, then run
`node node_modules/@theglitchking/hit-em-with-the-docs/hooks/session-start.js` there: it prints the JSON Claude receives.

## 3. The skill (capability)

`skills/documentation-lifecycle/SKILL.md` is model-invocable: Claude reaches for
it on its own when asked to find, write, update, retire, or reorganize documentation,
instead of needing you to run `/hit-em-with-the-docs:help` first. It carries the
full command surface — `integrate`, `maintain`, `archive`/`unarchive`,
`archive-candidates`, `audit` — and what to do when the guard denies something.

## Why layered

The guard alone would be a wall of denials with no explanation of the right path.
The brief and the skill alone would be advice the model is free to ignore. The
guard stops the irreversible things; the other two are what keep an agent from
walking into it in the first place.
