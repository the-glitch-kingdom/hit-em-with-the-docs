# hewtd reference

`hewtd reference [--check] [--json] [-p <docs path>]` writes one generated doc per declared list into `reference/` in the docs root, built only from the coverage detectors (#123).

Run `hewtd reference` to write, and `hewtd reference --check` in pre-commit or CI to exit 1 on drift. `hewtd coverage` counts these docs as named only.

| Doc | Holds |
|-----|-------|
| `reference/schedules.md` | cron files, CI schedules, task-queue beats |
| `reference/alert-rules.md` | alert rules |
| `reference/routes.md` | HTTP routes, under their router prefix when it resolves |
| `reference/cli.md` | CLI commands and flags |

A list with no entries writes nothing (a generated doc left from an earlier run is removed). No OpenAPI is read.

## What a doc holds

- Frontmatter: `generated: true`, `generated_by: hewtd-reference` (the marker), `sources` (the files listed). No date, no `last_updated`, no review stamp; review stays in the ledger (#122).
- One line per entry: name and `file:line`, in file, then line order. A rerun is byte-identical.
- No comment or docstring text. An early build copied screened comment text; review showed a value written in words ("ten dot zero dot zero dot five", a passphrase, "every night at three") or an instruction to an agent passes any filter, so the docs hold names and `file:line` only (fail closed).
- Never a value: cron expressions, thresholds, durations, defaults, hosts, ports, URLs and ids are not stated (the detectors carry none).
- An unnamed surface (#126) is listed by kind and `file:line`; a surface whose path holds a value is not listed.

## Safety and drift

- A doc at a target path that is not `generated: true` with the marker and the generated banner is never overwritten: the command names it, writes nothing, exits 1. A symlinked `reference/` folder or doc, or a docs root that resolves outside the repo, is refused the same way.
- `--check` writes nothing: exit 0 when every doc is current, 1 on drift (missing, stale, extra, or not ours). A doc is current only when it matches the render byte for byte once review-stamp lines (`last_verified`, `reviewed_by` and the others) holding a date, a version or a handle are set aside; a YAML comment, any other added text or a review field holding more than a stamp is drift, and a run rewrites the doc.
- Generated reference docs count as named only in `hewtd coverage`, never explained.
- After a write the domain and root indexes are regenerated. `reference` is not a built-in domain: its INDEX is written only when the repo registers it (`hewtd domain add reference`); the docs are otherwise reachable by search and the graph, and `hewtd link-check` passes either way.
