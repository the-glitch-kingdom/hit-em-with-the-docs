---
name: documentation-lifecycle
description: Create, update, retire, or reorganize documentation in a project managed by hit-em-with-the-docs (a `.documentation/` tree with domain folders). Use when writing a new doc, updating an existing one, deleting/deprecating/archiving a doc, fixing a broken docs link, wondering where a doc belongs, finding or searching for a doc, or when an INDEX.md/REGISTRY.md looks out of date. Also use when a tool call was denied by the hewtd lifecycle guard, or when logging an incident, recording a fact or gotcha, or otherwise working in the knowledge base (`.documentation/knowledge-base/`).
---

# Documentation lifecycle (hit-em-with-the-docs)

This project's docs live in `.documentation/`, split into domain folders. hewtd
owns that tree: it classifies documents, maintains their frontmatter, generates
the indexes, checks the links, and retires docs without destroying them.

**The one thing to internalize:** `INDEX.md` and `REGISTRY.md` are *generated*.
They are rebuilt from the documents on disk on every `hewtd index` / `hewtd
maintain`. Editing them by hand accomplishes nothing — your rows are overwritten
on the next run. To change what an index says, change the documents, then
regenerate.

Run every command with `npx @theglitchking/hit-em-with-the-docs …` (or `hewtd …`).

## Creating a doc

Write the markdown wherever is convenient, then:

```bash
hewtd integrate path/to/new-doc.md          # classifies + copies + registers it
hewtd integrate path/to/new-doc.md --dry-run  # preview the chosen domain first
hewtd integrate path/to/new-doc.md --review   # also write the reconcile review skeleton
```

Start from `templates/doc.template.md` (title, tier, domains, `purpose`, `symptoms`, `sources`, optional `external_refs`).

`integrate` also refuses any input that contains a secret (masked findings, not bypassed by `--force`; fix the value or use `hewtd secrets --baseline-add`). For a new doc it records up to `integrate.sources_max` file-level `sources`, never `last_verified`.

`integrate` refuses a file already inside the docs tree at a different path
("already in the docs tree"); use `maintain --fix` or `metadata-sync` for it.

`integrate` picks the domain from `--domain <id>` if given, else the doc's own
first `domains:` entry, else by keyword-matching the content. With `--domain`
the doc gets that domain plus any your own frontmatter lists, never a detected
extra. It **copies** the file into `.documentation/<domain>/` (the original stays
where it was; delete it yourself, unless you integrated a file already in place, which is rewritten, not copied; it refuses to overwrite a different doc of the same name), stamps frontmatter (`status: draft`, `tier:
guide`, `version: 1.0.0`, `last_updated`, `word_count`), and regenerates the
indexes. It never overwrites frontmatter you wrote yourself — it only fills what
is missing.

It then prints the new doc's reconcile lane (a new doc lands in `check`, since
nothing is verified yet), each missing or unverified reference (fix the doc, or
list the name under `external_refs`), and the next step: commit the doc, then
`/hit-em-with-the-docs:reconcile <doc>`. `--review` writes the review skeleton
for it at once; the skeleton needs no commit, but reconcile refuses to start on an
uncommitted doc.

Write `purpose:` (one sentence: the question the doc answers) and `symptoms:`
(plain strings: how a person would describe the problem, or the exact error
text) on every new doc. `integrate` does not invent a purpose (it never copies the first paragraph); a
missing one shows up as an audit warning. Titles must name the specific subject.

After `integrate` (or a direct write), finish with the one ending below.

A markdown file left outside `.documentation/` is invisible to hewtd: not
indexed, not link-checked, not validated. Don't hand-create `docs/` folders.

### The one ending for every create or update

A doc you write or edit with hewtd (a new file, `integrate`, or an edit to a reviewed doc) is not finished until it has been through reconcile, so it ends with
`last_verified`, a `verify` verdict in the ledger, every missing ref decided (fix it, or `external_refs`), a `purpose`, `symptoms`, and a commit. You are the judge:

```bash
hewtd reconcile --changed --write-review   # lists docs created or changed since their last review, writes one review file
# for each entry: check the doc against the code, set "verdict": "verify", fill "sources",
# "external_refs", and "frontmatter" (purpose, symptoms); tick "- [x] accept"
hewtd reconcile --apply .hewtd/reconcile/review-<batch>-*.md   # stamps last_verified, records the verdict, commits
```

`--changed` needs no commit first; apply commits the docs it touches in one batch. `hewtd audit` warns (`DOCS_UNREVIEWED`) with the count while any are left, and the opt-in pre-commit hook
(`hewtd hooks install`) warns about staged ones (hewtd's own `--apply` commits are exempt via `HEWTD_REVIEWED_COMMIT`; without the local ledger a doc is unreviewed when it has no `last_verified`, is uncommitted, or was committed after its `last_verified` day); set `reconcile.require_review: true` to make the hook block the commit instead. `integrate --review` is the single-doc form of the same step.

### The `status` vocabulary is extensible

`draft`, `active`, `deprecated`, `archived` are built in and always valid. A
project may declare **additional** values in `.claude/hit-em-with-the-docs.json`
under `status: []` — e.g. `complete`, `current`, `in_progress`.

Check that config before "fixing" a `status:` you don't recognize. If the value
is declared there it is correct, and rewriting it to `active` is the drift, not
the fix. Match the vocabulary the corpus already uses when authoring new docs.

Note that `status` and `implementation_status` are separate fields with separate
vocabularies — `complete` is a built-in *`implementation_status`* value and leaks
onto `status` constantly.

## Finding a doc

A connected docs search tool (such as `search_hybrid`) comes first: it matches by meaning, while the commands
below match only the words you type. Without one, or for an exact name or error text, rank the docs with the search tools the OS has.
Replace `word1|word2|word3` with 2 to 4 distinctive words from the question, including likely synonyms.

Linux, macOS and Git Bash:

```bash
grep -rioE 'word1|word2|word3' .documentation --include='*.md' --exclude-dir=archive --exclude-dir=reports --exclude-dir=drafts --exclude=INDEX.md --exclude=REGISTRY.md | awk -F: '{c[$1]++; if(!s[$1,tolower($2)]++)w[$1]++} END{for(f in c)print w[f],c[f],f}' | sort -k1,1nr -k2,2nr -k3 | head -20
```

PowerShell 5.1 and later:

```powershell
Get-ChildItem .documentation -Recurse -Filter *.md |
  Where-Object FullName -CNotMatch '[\\/]\.documentation[\\/](.+[\\/])?((archive|reports|drafts)[\\/]|(INDEX|REGISTRY)\.md$)' |
  Select-String 'word1|word2|word3' -AllMatches | Group-Object Path |
  ForEach-Object { $m = @($_.Group.Matches.Value.ToLower()); [pscustomobject]@{ W = @($m | Sort-Object -Unique).Count; H = $m.Count; P = Resolve-Path -LiteralPath $_.Name -Relative } } |
  Sort-Object W, H -Descending | Select-Object -First 20 | ForEach-Object { "$($_.W) $($_.H) $($_.P)" }
```

Each line is: how many of the words the doc contains, total hits, path. Read the top few, not just the first. If they
do not answer the question, change the words before opening more files. Plain `grep ... | head` is a poor substitute: it
shows whichever files come first, and `archive/` and the generated indexes crowd out the answer.

To list the docs with a frontmatter value, match both list styles, because `domains`, `tags` and `audience` can be written
`[a, b]` or one per line. This also finds a few docs that have the value in another list:

```bash
grep -rlE "^(domains:.*[^a-z-]security([^a-z-]|$)|[[:space:]]*- ['\"]?security['\"]?[[:space:]]*$)" .documentation --include='*.md' --exclude-dir=archive --exclude=INDEX.md --exclude=REGISTRY.md --exclude-dir=reports --exclude-dir=drafts
```

```powershell
Get-ChildItem .documentation -Recurse -Filter *.md |
  Where-Object FullName -CNotMatch '[\\/]\.documentation[\\/](.+[\\/])?((archive|reports|drafts)[\\/]|(INDEX|REGISTRY)\.md$)' |
  Select-String '^(domains:.*[^a-z-]security([^a-z-]|$)|\s*- [''"]?security[''"]?\s*$)' -List |
  ForEach-Object { Resolve-Path -LiteralPath $_.Path -Relative }
```

Traps:

- `.documentation` is a hidden folder. `rg` skips it unless you name the path or pass `--hidden`.
- Do not end a pattern with a bare `$`: files with Windows line endings will not match. Use `[[:space:]]*$`.
- Alpine's BusyBox `grep` has no `--include`; install GNU grep there.
- `hewtd search <pattern>` counts matches of one pattern per doc. It does not rank by several words.

## Updating a doc

Edit the document normally, then:

```bash
hewtd maintain --quick     # regenerate indexes + sync metadata
hewtd maintain --fix       # also auto-fix what it can
```

Then run the one ending below: an edited doc drops its earlier review until it is reviewed again.

Never hand-edit `INDEX.md` or `REGISTRY.md` — a `PreToolUse` guard denies it.

## Retiring a doc

**Documents are never deleted.** hewtd's own source contains no `rm`/`unlink`
calls anywhere, and the guard denies shell deletion of anything under
`.documentation/`.

Two distinct steps, often confused:

| | What it does |
|---|---|
| `status: deprecated` | Flags *intent*. The doc stays in its domain folder, still indexed, still scanned. `audit` raises an INFO nudge toward archiving. |
| `hewtd archive <file>` | Actually retires it. |

```bash
hewtd archive .documentation/api/old-guide.md --dry-run
hewtd archive .documentation/api/old-guide.md -r "superseded by v2 guide"
hewtd unarchive .documentation/archive/api/old-guide.md   # lossless restore
```

`archive` moves the doc to `archive/<same-subpath>/` (preferring `git mv` to keep
history), stamps `status: archived`, `archived_on`, `archived_from`, and
`archived_reason`, and reindexes so it drops out of its domain INDEX. The
`archived_from` stamp is what makes `unarchive` exact — **a hand-rolled `mv`
loses it**, and there is then nothing to restore from.

**Link guard:** `archive` refuses if active docs still link to the target,
listing each offender so you can fix them first. `--force` overrides, and the
inbound links go dangling.

`hewtd archive-candidates` lists docs that may warrant retiring — advisory and
read-only, it never moves anything. Nothing is ever auto-archived.

Point a replacement at the old doc with `superseded_by: <path>` in frontmatter.

## Archived content: referenceable, never concrete

**Anything under an `archive/` folder — at any depth — is history, not truth.**

It is excluded from every hewtd scan: not indexed, not audited, not
link-checked, not metadata-validated, never counted. Links *into* it still
resolve, so history stays reachable and you may cite it as "what we used to do."

What it is **not** is evidence of how the system works now. Never quote an
archived doc as current behavior, never carry its claims into a new doc, and
never treat a `status:`/`version:` inside it as live. If it turns out an archived
doc is still correct and still needed, it should be restored, not read in place:

```bash
hewtd unarchive .documentation/archive/api/old-guide.md
```

Editing a file under `archive/` is not destructive, but it is almost always a
mistake — the edit lands in a subtree nothing reads, so it changes nothing anyone
will see. The guard warns when you try.

## The knowledge base

Alongside the domain docs, `.documentation/knowledge-base/` (the vault; its
location is `vault.root` in `.claude/hit-em-with-the-docs.json`) holds
operational knowledge in three tiers, each with a template in
`templates/knowledge-base/`:

- **Incidents:** `incidents/YYYY-MM-DD-<slug>/` holding `narrative.md` (tier
  `incident-narrative`: what happened) and `facts.md` (tier `incident-facts`:
  which facts it produced, strengthened or weakened).
- **Facts:** `facts/<id>.md` (tier `fact`), one atomic claim each, with
  `confidence`, `last_verified`, `provenance` and ideally a `verify_command`.
  Gotchas are facts tagged `gotcha`, with an `## Instead` section.
- **Symptoms:** a `symptoms:` block in a playbook's frontmatter maps an alert
  name, user phrase or error pattern to a section of the playbook, and `cites:`
  the facts that step relies on. `symptoms/INDEX.md` is generated from them.
  A fact may also carry `symptoms:` as plain strings of literal error text
  (`- "pkill -f: Exit code 144"`); only facts may use that form.

Logging an incident:

```bash
# 1. write incidents/<YYYY-MM-DD-slug>/narrative.md (or convert an old flat file:)
hewtd migrate-incident path/to/old-incident.md --dry-run
# 2. turn the narrative into facts (the slash command proposes, this writes)
/hit-em-with-the-docs:extract-facts incidents/<YYYY-MM-DD-slug>/
# 3. give the playbook that handles it a symptoms: entry (playbook-symptoms
#    template), then cite the fact from it
hewtd cite <fact-id> -f <playbook.md> --error-pattern '<pattern>'
# 4. check it
hewtd maintain && hewtd audit --strict
```

`hewtd audit-facts` lists facts past their review window;
`--run-verify <id>` re-checks one and `--run-verify-all` re-checks every fact
with a `verify_command`. `/hit-em-with-the-docs:help` covers the rest.

Reconciling existing docs with the code: `/hit-em-with-the-docs:reconcile <domain|folder|files>`
(`--next N` resumes, `--status` shows progress; `--stage`/`--staged`/`--promote`/`--undo` rotate a reconciled copy in as the live docs and keep the old tree cold, see `docs/cold-rotation.md`). The CLI triages and applies;
the slash command does the judging; nothing changes until you accept.
A doc that cites things this repo cannot check (third-party names, other
products' files) lists them in frontmatter `external_refs: [..]` so they are
not reported `missing`; the slash command covers the review loop.

## Checking the tree

```bash
hewtd audit                # policy + drift violations, health score
hewtd link-check           # broken internal links
hewtd index --dry-run      # what the indexes would become
```

`audit` also raises advisory `RETRIEVAL_*` warnings (never a failing exit
code). How to clear each:

- `MISSING_PURPOSE`: add `purpose:`. If the doc has `summary` or `description`, run `hewtd fix-retrieval-fields --apply` (it also drops filler and clears `Documentation for <title>` purposes).
- `WEAK_PURPOSE`: rewrite it as the question the doc answers.
- `GENERIC_TITLE`: rename to the specific subject; make titles unique.
- `MISSING_SYMPTOMS`: add `symptoms:` to runbook and troubleshooting docs.
- `OVERSIZED`: split into one topic per doc.
- `NEAR_DUPLICATE`: merge, or archive one.

Details: `docs/retrieval-fields.md`.

`audit` also raises advisory `OVERVIEW_*` warnings (2.13.0+) for a flow of
`min_cluster_size` or more linked docs:

- `OVERVIEW_MISSING` (one per dense flow, not per domain): write an overview from `templates/overview.template.md` (`kind: overview`, one link per stage) and link at least 60% of the cluster's docs. A `kind: overview` doc that links too few also lands here.
- `OVERVIEW_STALE_LINKS`: the overview exists but misses some docs; add the links the warning lists.

When you document a cross-cutting flow, write an overview rather than another
topic doc. Never treat a generated `INDEX.md` as an overview. Note that
`hewtd maintain --fix` adds `Part of: [Title](...)` lines to member docs
(`overview.backlinks: false` turns that off).

`audit`'s `index-drift` rule reports any document on disk that its domain's
`INDEX.md` fails to list — the fix is always `hewtd index`.

## If the guard denied your tool call

It denies exactly two things, both destructive:

- **Editing a generated `INDEX.md`/`REGISTRY.md`** → change the documents and run
  `hewtd index`.
- **Deleting a doc under `.documentation/`** → use `hewtd archive` instead.

Both rules are opt-out via `.claude/hit-em-with-the-docs.json`:

```json
{ "enforcement": { "block_index_edits": true, "block_doc_deletion": true } }
```

Turning one off is a deliberate choice by the human who owns the repo — not
something to do to get past a denial.
