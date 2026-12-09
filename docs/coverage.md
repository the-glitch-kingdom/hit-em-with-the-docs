# Code coverage (3.7.0, #117; 3.8.0, #120; 3.9.0, #124-#128)

`hewtd coverage` answers one question: of the things the code declares, which ones do the docs cover? It lists
each declared surface, grades it against the docs, prints a table, and drafts what is missing through the same
engine as `reconcile --gaps`. It is deterministic, never calls a model, and is read-only unless you pass
`--write-review`. Nothing lands in the docs without `reconcile --apply`.

```bash
npx hewtd coverage                        # the table
npx hewtd coverage --json                 # machine-readable
npx hewtd coverage --write-review         # drafts to .hewtd/reconcile/review-<batch>-coverage.md (--batch <id>)
```

The judging pass is the slash command `/hit-em-with-the-docs:coverage` (`commands/coverage.md`).

## Surfaces (declared only)

Detectors live in `src/core/coverage/surfaces/detectors.ts`; adding one is adding an entry to
`SURFACE_DETECTORS`. Only what the code declares is in scope: no procedures, git history or runbooks.

| Kind | Found in |
|---|---|
| scheduled job | crontab and `cron.d` files (named by the script or program the line runs, not by wrappers such as `flock`, `cd X &&`, `nice`, `timeout`, `sh -c`, `python`, `node`, `bundle exec` or `VAR=..`, interpreter options and their values, or the user column of `/etc/crontab` and `cron.d` files; a management runner is named by its subcommand: `manage.py clearsessions`, `rake db:cleanup`, `artisan X`, `npm run X`, `yarn X`, `make X`, `rails runner`; `docker`/`kubectl exec` by the command run inside, `flock -c` and `sh -c` by the quoted command; two jobs on different lines are never merged; `@daily`, `@reboot` and the like too), GitHub workflow `schedule`, Kubernetes `CronJob`, celery beat (`beat_schedule` in any case, `CELERY_BEAT_SCHEDULE`, one-line entries), APScheduler |
| alert rule | Prometheus rule files, Grafana alert JSON |
| HTTP route | web framework route declarations |
| CLI command and flag | argparse, click (multi-line `@click.option(`, `@click.command`, `@<group>.command`, with or without a name), commander style declarations |
| CI workflow and job | GitHub workflows, GitLab CI jobs |
| background task | celery tasks, sidekiq workers |
| constant | numeric constants (a size, timeout or limit) at module level or in a class body (Python class bodies; Java/C#/Kotlin/Rust `static`, `final`, `const`; TS `static readonly`), and annotated collection constants (`BOUNDS: List[int] = [...]`, `X: Record<number, number> = {...}`), which are named and never stated |
| config key | declared config keys |

Generated files, tests, root-level `vendor/`, `third_party/` and `archive/` folders and `node_modules` are skipped (`src/vendor/` and `src/archive/` are the repo's own code and are graded); `coverage.ignore` covers
the rest. **Known limit:** there is no Go detector, so cobra commands and flags and Go
constants are not detected. A Go repo shows only its CI, schedules and alert rules.

## Grades

| Grade | Meaning |
|---|---|
| `absent` | no doc names it |
| `named` | a doc names it (whole identifier, split spellings too) but says nothing about what it does or holds, or the doc does not cite the surface's source |
| `explained` | a doc that cites its source has a sentence about it (a verb phrase, or any sentence that is not a list with the name and at least 3 other content words: words that are not stop words, other surface names or list items), or a section under a heading with its name; a constant is explained when a doc states its value next to its name |

A name inside a list of three or more single-name items, with an optional lead-in and `and`/`or` joiners (`Scheduled: purge_trials, send_digest, rotate_logs`, `The jobs are a, b and c`; snake, kebab and camel names are one item each)
stays `named`: the other items are not words about it, unless another sentence about that one name says what it does.
Named is not covered. Archive docs do not count. Knowledge-base docs count like any doc and are never judged
against the code. A repo with no docs folder grades every surface `absent` instead of failing.

The table is per surface kind and code area (first folder of the source file). A kind the code declares as a
list (schedules, alert rules, routes, CLI flags, config keys) is listed under "generate the reference first":
generate or link the list from the code rather than writing each entry out.

## What is skipped and how names match

What coverage leaves out, and how each kind of surface is matched in a doc. Each rule is a reason a surface can read `absent` or `named` when a human would call it covered.

**Skipped on purpose**

- **Docs with `generated: true` in their frontmatter** never count toward coverage, however complete they are (`load_doc_texts`, `src/core/coverage/decide.ts`). Search leaves such docs out too, so the tools agree. Write the sentence in a hand-written doc that cites the source.
- **Generated code files** are not scanned for surfaces, and not located for drafts. A file is generated when one of its first 8 lines says `@generated`, `do not edit`, `auto-generated` or `generated by` (`GENERATED` in `src/core/coverage/locate.ts`, applied in `src/core/coverage/surfaces/index.ts`).
- **Route-shaped text in a docstring, block comment or line comment** (`@router.get("/x")` in a usage example) is prose, not a route the file serves (#125). Only a Python, JS/TS, Go or C file the lexer can read is checked this way; any other file keeps every match.
- **Unnamed surfaces** (the name held a value, or was one letter or a stop word) are reported by kind and `file:line` outside the ratio, never graded (#126). See [Unnamed surfaces](#unnamed-surfaces).

**How names match** (a doc names a surface when the whole identifier appears, case-insensitive, with no word character on either side)

| Surface | What the doc must write |
|---|---|
| CI job, CI workflow, CLI command with a **single word** name (`build`, `gate`, `full`, `guard`, `deploy`) | the name in **backticks**. Plain prose ("the full job") does not count: `GENERIC_KINDS` in `src/core/coverage/grade.ts`, to avoid matches on ordinary words. A name of two or more words (`reindex-search`, `unit-tests`) also matches as prose, and with spaces, underscores or no separator |
| any kind, name under 2 characters or a stop word | the name in backticks |
| route | the local path as the decorator writes it (`/{item_id}`), or the **route prefix** plus that path, or the method plus the full path (`GET /api/v1/items/{item_id}`). A longer path never matches a shorter route (`/items/{item_id}/history` does not name `/{item_id}`) |
| flag, alert rule, job, task, constant | the name; identifiers also match their split spellings (`purge_sessions`, `purge-sessions`, `purge sessions`). A constant is explained when a doc states its value next to its name |

**Route prefixes (#124).** A route surface keeps the path as the decorator writes it, and also records the prefix of the router it hangs on:

- FastAPI: `APIRouter(prefix="/api/v1/items")` in the same file, and `include_router(<router>, prefix="/api/v1")` in any file. The router is found by its import (`from app.routers import items` then `items.router`, or `from app.routers.items import router as r`), relative and absolute, and nested includes add up.
- Express: `app.use('/api/items', router)` and `router.use('/sub', child)`, with the router in the same file, imported (`import`) or `require`d, with a literal path.

A prefix that cannot be read (a variable or template, an unknown import, a router mounted at two prefixes) is dropped and the surface is matched by its local path alone, as before. The prefix goes through the same value screen as the path: a prefix holding a host, IP, key or id makes the whole surface unnamed. Flask `url_prefix` and NestJS `@Controller` are not read.

## Triage

Absent surfaces, and named ones that carry behaviour (jobs, alerts, tasks, constants), go through the gaps
engine (`src/core/coverage/`), which gives each one outcome (extend a doc, new doc, covered) with the same
rules as `reconcile --gaps` in [reconcile.md](./reconcile.md). A named surface is never `covered`: it extends the
most specific non-hub, non-knowledge-base doc that names it (one that cites its source first), and its located line
is listed for the judge to write what it does; a named constant with a stateable value is stated. Surfaces already have their `file:line`, so
locating is skipped.

Never overwritten: a `create` entry whose path is taken gets a numbered sibling and apply refuses to
overwrite. Drafts use the shipped templates. Institutional knowledge is protected: coverage only adds what the
code declares; it never proposes rewriting or archiving a knowledge-base fact because the code does not show it, and a
knowledge-base doc is never an extend target (a fact that already states it still counts as covered).

## Security rules

- **No values** in the table, `--json`, review files or drafts: hosts, IPs, ports, IDs, URLs, credentials, key
  material, env or config values and defaults. Names are fine. A code constant (size, timeout, limit) may be
  stated; a number under a credential-like name or a network name (bind, relay, collector, exporter, broker, sink,
  agent, otlp, statsd, syslog...) may not, a well-known port number is never stated, whatever the name measures
  (`BIND_MAX = 8080`), and a bare integer from 1 to 65535 is stated only when the name says what it is (timeout, ttl, interval, size, bytes,
  max, limit, count, code, digits, ratio...), so `OTLP_COLLECTOR = 4317` and `LEVEL = 3` go to the judge. Underscored numbers
  (`5_432`) are read as numbers, simple integer arithmetic is evaluated, and the port check runs on the result and on each
  operand (`8000 + 80`). A hex literal over 6 digits (a key, hash or hex IP) is never a constant, and every constant value also
  passes the key-token and value rules.
- **Names are screened too.** Every surface name from every detector passes the gate's value rules and the secrets
  scan, run on the name as written, with `_` and `-` read as spaces (dashed digit runs rejoined to an IP), and split
  at letter, digit and case boundaries, so `sync_to_10.0.0.5`, `High5xxOn10.1.2.3` and `deploy-to-10-0-0-5` are found; a
  key-shaped token inside a name (`backup_s3_<key>`, `sk-`, `ghp_`, `AKIA`, `xox`, `npm_` prefixes, long hex or mixed
  runs) is a finding too. A name with a finding (a host, `host:port`, IP, environment resource name such as `sync-prod-eu-west-1`, key
  or id shape) is replaced everywhere (table, `--json` name, key, query, facets, review files) by `<kind> at
  file:line`, for example `scheduled job at deploy/crontab:3`, and the surface is matched by its position, never
  by the value. Route segments that are ids or keys (key-shaped tokens such as `sk_live_...`; a segment, or a dash-separated piece of one, of 6+ characters that mixes letters and digits or looks like base64; a known key prefix such as `sk-`, `pk_`, `xox`, `ghp_`, `AKIA`) become `:param`, and a query string is dropped from the name; version segments (`v1`, `v2beta`) stay. A crontab line that runs a URL (`curl`,
  `wget`) is named by position, never by the URL. Names are normalized first (repeated separators collapsed, leading zeros
  stripped from digit groups: `sync_010_000_000_005`, `10__0__0__5`), IPv6 forms (`fe80::1`, `[::1]`) count, a run of 8 or
  more digits or an 8-digit hex token in a name is an id (decimal and hex IPs), and `_` is also read as `-` for environment
  resource names (`notify_db_prod_01`). A cron script name loses only a script extension (`.sh .py .rb .js .ts .php .pl
  .bash`), so `backup_to_10.0.0.5` keeps its IP and is withheld.
- **File paths are screened too.** Each path segment (folder, file name and stem) passes the same name screen. A surface
  whose path holds a value is not graded or drafted: it is held for a human with the reason `value in file path`, shown
  as `[withheld path]` everywhere, and no doc is ever named from such a stem. Hostname-shaped names such as
  `config.local.ts` or `docker-compose.dev.yml` are not read as hosts in a path.
- **Facets by context (`reconcile --gaps`).** A facet is a value, and is withheld, when every match in code sits inside a string literal that is shaped like a value (a host, URL, key, id or password) or set under a value name (`"password": "..."`), inside an option argument of a shell line (`-p<x>`, `-H "..."`,
  `--password=...`, `--token ...`), inside URL or DSN userinfo, or in a heredoc body; when its text without regex escapes is
  key-shaped; or when it holds a value by the name screen. A literal that is an import path, an env var name, a route path or
  a flag is a name, and so is any other quoted literal or comment text (a fixture file name, a flag in a comment). Identifier facets outside literals are unaffected. A gaps question that holds a value is shown as
  `[redacted question]`. A withheld facet is carried as a count, never as text: it is not compiled or matched (no doc, line or list entry holds it), never located, never merges misses, never covers a declared-list entry, never names a doc, and the report says `N facet(s) withheld`. Its own located lines are read only by the security-check hold. A doc holding every other facet does not cover the miss, and a miss whose every facet is withheld is listed under "needs a human". `hewtd coverage` builds its facets from screened names, so only the line-shape rule applies there.
- **Routing is code-based.** A unit is withheld for a human only when a located line is an auth, crypto or
  credential check, found by code shape across languages (decorators, attributes, middleware and guards naming
  auth, permission, role, login or admin; a token, secret, password, signature or expected value compared;
  hashing, signing or password-hash calls; TLS verification turned off), and by a general rule: a security operand
  word (token, key, password, role, owner, policy and the like, after splitting identifiers) on a line with a check form
  (an equality, equals, compare, verify, an `in` test, an is/has/can predicate, a guard); crypto API calls count alone. A topic word alone (login, token, an `auth` folder) keeps it drafted, marked
  "security-adjacent: judge carefully".

## Unnamed surfaces

A surface whose name the detector cannot give (a crontab line that runs a one-letter command, a route whose path holds a
value) has no name a doc could contain, so it is never graded. It is reported as `N surface(s) unnamed` with its kind and
`file:line` only (never the name text), is outside the coverage ratio, and sits under the new `unnamed` key of
`--json` (`{ total, by_kind, entries: [{ kind, file, line }] }`). A surface whose file path holds a value stays held, as before.

## Module surfaces (opt-in, 3.10.0, #127)

Many source files declare none of the surfaces above (services, components, hooks, scripts). `coverage.modules` in `.claude/hit-em-with-the-docs.json` lists them as `module` surfaces:

```json
{ "coverage": { "modules": { "include": ["src/**"], "exclude": ["src/legacy/**"], "min_lines": 15 } } }
```

- `include` (required, globs or path prefixes; `**` for everything), `exclude` (globs) and `min_lines` (default 15 non-blank lines). A block without `include` is off. Unset, nothing changes: no `modules` key, no extra text, the same output as 3.9.0.
- Every git-tracked file that matches `include`, not `exclude`, and has at least `min_lines` non-blank lines is a module. Tests, generated code, migrations, `node_modules`, `vendor/`, `coverage.ignore` paths, credential stores and key, env or certificate files (`.aws/`, `.ssh/`, `.pgpass`, `*.tfvars`, `*.tfstate`, `*.pem`, any path segment naming a secret, credential, password or token) and symlinks leaving the repo are never modules, even when `include` names them.
- A module is matched by its repo path, or by its file stem written in backticks (a bare stem such as `index` is a word, not a name). A doc names a module by writing either, or by citing the file or a folder holding it in `sources`. It explains it when it cites the file itself (a folder citation never explains) and has a sentence or a section about it, the same rule as every other surface.
- A path that holds a value (an IP or an id in a folder or file name) is counted under `held` and never named.
- Reported in its own `Modules` row in the text and under `modules` in `--json` (`total`, `absent`, `named`, `explained`, `held`, `entries` of `{ file, grade }`). The headline ratio and `by_kind` do not change. Modules are graded only; no drafts. With `targets.code_coverage` set too, `hewtd audit` adds a `code_coverage_module` row.

## Reference docs count as named only (3.10.0, #123)

A doc written by [`hewtd reference`](./reference-command.md) (`generated_by: hewtd-reference`) is read by `hewtd coverage` even though it is `generated: true`, but it grades a surface `named` only, never `explained`, for surfaces and modules alike: a generated list names what the code declares and says nothing about why. Other `generated: true` docs are still skipped. With no reference docs present, output is byte-identical to 3.9.0. `reconcile --gaps` and drafts still skip reference docs.

## Ignore list

`coverage.ignore` in `.claude/hit-em-with-the-docs.json`: surfaces held on purpose. Each entry is a path prefix
or glob, or a surface `name`, with an optional `reason`. Held surfaces are counted apart, never as misses.

```json
{ "coverage": { "ignore": ["vendor/**", { "name": "DEBUG_LIMIT", "reason": "debug only" }] } }
```

## Audit target (opt-in, advisory)

`targets.code_coverage` in the same file adds a row per surface kind to the `hewtd audit` Targets section
([docs-targets.md](./docs-targets.md)): the share `explained`, against `min` (default 0.8) with a `reason`.
It is not written by `upgrade-check --fix`, never adds an audit issue and never fails `audit --strict`.

```json
{ "targets": { "code_coverage": { "min": 0.8, "reason": "declared code is explained in a doc" } } }
```

## Release gate

`npm run gate:coverage` (in `prepublishOnly`, a sibling of `gate:gaps`) runs the command against the synthetic
fixture with one case per detector, plus checks: ignore list holds, generated files skipped, declared lists
get "generate the reference", every stated fact is true at its `file:line`, read-only without
`--write-review` and nothing overwritten, and a secret scan of every output.

## Troubleshooting

- **A surface shows `named`, not `explained`**: a doc mentions the name but has no sentence about it. Add one
  in a doc that cites the source file.
- **A surface is missing from the table**: no detector matches its framework or language (see the Go limit), or
  the file is generated or on `coverage.ignore`.
- **`for_judge` entries with `verdict: null`**: hewtd states only simple constants; read the cited lines and
  write the sentence, or leave it for a human.
- **Two surfaces merged into one new-doc draft**: the file name comes from the first facet and the title from
  the first question, so they can differ. Rename before applying.
- **A constant under a path containing `auth` goes to `for_judge`**: judge it; it is not withheld.

## Changes in 3.8.0 (#120)

`coverage` and `reconcile --gaps` share the engine, so the triage rules in [reconcile.md](./reconcile.md) apply: table file maps and file-map or inventory docs are hubs; a new doc goes in the majority folder of nearby docs and is titled from its subject; merges follow declared-list and same-block rules with no inherited `nearest_doc` and a per-member security split; the "generate the reference" hint sits beside drafts and covers only list entries; docstrings and block strings are not security checks; names in literals and comments are names. Class-level and annotated collection constants are surfaces (see the constant row above). `gate:gaps` is 31 checks, `gate:coverage` 40.

## Known limits

- Allowlists and ids (3.8.0 review round 2): Option arguments and command phrases use allowlists (3.8.0 review round 2): an argument after `--flag=` or `--flag` is a name only when it is one of dev, optional, peer, true, false, none, all, json, text, yaml, patch, minor, major, latest, debug, info, warn, error, silent, verbose (so `--omit=dev` stays a name and `--target build`, `--as=alice` are values); short flags with anything attached are values. A command phrase is a name only when it starts with a known tool, holds a long flag, and EVERY other word is a bare `--long-flag` that is not a value name, a `--flag=<one of those values>`, or a subcommand word from that tool's fixed list (`npm audit fix --package-lock-only`, `git push --force-with-lease`); any other word (`npm login alice --force`, `kubectl config set acme`, `npm cmd --passphrase=swordfish`) makes the whole phrase a value. A file name inside a literal is shown only with a directory part whose first segment is fixtures, fixture, __fixtures__, tests, test, __tests__, spec, specs, docs, doc, config, configs, scripts, src, lib, examples, templates, migrations, schemas, public, assets or .github (`fixtures/x.json`); a bare `acme-corp.json` or `data/alice.json` is a value. A number under a name with a whole singular token uid, pid, gid, user, owner, customer, admin, email, name, root, support or billing (`ADMIN_UID = 90210`, `SUPPORT_USER = 31337`, `USER_LIMIT`) is never stated, in every language; a plural measure (`MAX_USERS = 500`) still is. A security check in a merged unit holds only its own member, so a neighbouring non-check line of the same guard can be drafted; the judge is told to state no check internals.
- Review round 3 (3.8.0): prose (comment and docstring) lines are skipped only in the languages whose lexer is checked against a real parser: Python (`.py`, `.pyi`; the `ast` module), JS and TS (`.js`, `.mjs`, `.cjs`, `.ts`; the TypeScript parser; `.jsx`/`.tsx` and JS with JSX or a `<!--` comment opener mark nothing), Go (`go/scanner`) and C/C++ (`gcc`). Every other language (Kotlin, Swift, Scala, C#, PHP, Java, Rust, Ruby, CSS) holds every line as in 3.7.0, because string interpolation there (`${...}`, `{$...}`, `\(...)`) and C# or Swift raw strings are not tracked. A check mentioned in a comment in those languages still goes to a human (the safe direction). A long flag that names a person or account in ANY of its words (`--customer-acme`, `--user-jdoe`, `--as-alice`, `--name-only`) makes its phrase a value, and a path with an empty, `.` or `..` segment (`docs/../data/x.csv`, `fixtures//x.json`) is a value. Review round 4: in a language whose comments do not nest, `/*` inside an open comment opens nothing (so `/*/` closes it), and a file holding a lone CR, U+2028 or U+2029 (line terminators where JS or Python end a `//` or `#` comment and the lexer does not) marks nothing. Accepted shapes, by the allowlist design: a bare long flag whose words are not person or account words is shown whatever else they say (`--acme-corp-project`), and plain segments under an allowed folder are shown (`fixtures/acme-corp/x.json`); a judge should not copy such a name into a doc when it is a customer or person.
- Value overlap (3.8.0 security review): a facet is withheld when ANY match of it on ANY located line overlaps a value span, so `-pSup3rS3cretPw` and `-usvc:pw` (the value starts after `-p`/`-u`) are withheld, not only a facet wholly inside a value; the 3.7.0 wholly-inside rule still holds as well. An option argument is a value when it is a short flag with attached characters (`-pX`, `-uX`, `-hX`, always), when the long flag names a value or a person (`--password`, `--token`, `--user`, `--username`), or when the argument is not a plain lowercase word (digits, mixed case, a separator other than `-`, key-shaped); `--omit=dev` and `--omit dev` stay names. A command phrase is a name only when its first word is a known tool (npm, npx, yarn, pnpm, pip, pipx, poetry, uv, git, docker, kubectl, helm, terraform, make, cargo, go, node, deno, bun, python, python3, ruby, bundle, rake, rails, gem, mvn, gradle, dotnet, hewtd, gh) and every other word is a `--flag` that is not a value name or a lowercase subcommand word that is not a value name; a word after a flag without `=` is never allowed, so `ledger deploy swordfish --prod` and `su postgres --login` are values. A facet whose exact text is a surface name the detector found on that line is not counted as an overlap. A name that also sits inside a quoted value on a line (`# emits user.created, see "user.created"`) is withheld.

- A withheld facet is gone from the miss, so a miss with one withheld and one name facet is drafted from the name facet's lines only, and the withheld part is always handed to a human. A name written as a plain quoted word in a list no detector reads (a TypeScript `{ name: 'x' }` list) is a value by the literal rule and withheld; write such lists in a form a surface detector names, or state the fact by hand.
- `explained` means a citing doc has a sentence about the surface, not that every why is there: a nightly job can be `explained` while the reason it keys on idle time is missing. Read it as "not a gap by name", not "fully documented".
- Collection constants need a type annotation or a typed declaration (Java/Kotlin/C# `Map<..>`, `int[]`, `List.of(..)`, `listOf(..)`, `new[] {..}`; Kotlin in a top level or companion `object`), are never stated, and are skipped when the name looks like a credential or the first line holds a key. Supported: Python and TypeScript with a type annotation, Java, Kotlin and C# typed fields and arrays or a collection factory call. Not detected: unannotated collections in other languages and indented constants outside a class (function locals, TS/JS local `const`). In Java and C# a field needs `static` or an access modifier with `final`/`const`/`readonly`, so a method-local `final int X = 7;` is skipped (and a package-private `final int X` field is missed). PascalCase names (`public const int MaxSeats`, `static readonly int[] Tiers`) are constants in `.cs` files only, with the same screening.
- A file is a declared list when the surface detectors (or the older regexes) find 3 or more entries of one list kind in it (celery beat with `crontab()` or `timedelta`, Flask/FastAPI decorators, flags, keys); an entry that opens a block covers, for the hint, its own key or name line and, within its next 4 lines, only its schedule, route path or flag line (never a task path or options line). Multi-line decorators (`@router.post(\n  "/orders", ...)`), `api_route`, `websocket` and Flask `add_url_rule` are routes.
- Two misses whose facets sit in one file within 30 lines (`FILE_TIE_WINDOW`) still merge, except on a declared-list file; this is a shortcut, tighten it if unrelated misses collapse.
- Surfaces come from `git ls-files`: untracked files are not scanned. Outside a git repo, or with nothing committed, the table is all zero and `hewtd coverage` prints a warning (also in `--json` `warnings`).
- A cron line with `&&` or `;` is named by its first non-`cd` command; later commands in the chain are not separate jobs. A `(...)` subshell is unwrapped. A name shorter than 2 characters or a stop word (`a`, `the`) becomes `scheduled job at file:line` and a surface with such a name is matched only inside a code span.
- A click command named from its function (`migrate_data` is `migrate-data`) is located by position (its decorator line), since the name is not spelled there. A boolean flag pair (`--shout/--no-shout`) is the first long flag.
- GitLab jobs are top-level keys (`test:unit:`, quoted, with a trailing comment) holding `script`, `trigger`, `extends` or `run`; reserved keys (`stages`, `variables`, `default`, `include`, `workflow`, `image`, `services`, `cache`, `before_script`, `after_script`) and hidden `.jobs` are skipped.
- The content-word rule is lexical: three content words in a sentence with the name explain it even when the sentence is not accurate; a doc that does not cite the source never explains it (except a stated constant value).
- A heredoc is found only when its `<<TAG` is within 200 lines above; a multi-line string literal other than a heredoc is
  read line by line, so a value on a continuation line is caught only by the other rules.
- Inside a quoted literal a matched facet is a value unless it starts with `--` (a long flag, optionally `=word`) or `/` (a
  route or absolute path), as in 3.7.0, and it passes the name screen. Four shapes are added as names: a bare one-letter flag
  (`-v`; never with attached characters, so `-ptopsecret`, `-uroot` and `-hprod-db-1` are values); a file or path ending in a
  known code, data or doc extension under a project folder (`fixtures/orders.json`; a bare `john.smith.json` or `data/x.json` is a value,
  see Known limits); a command phrase with a known tool first, a `--long-flag` and only that tool's subcommand words, no short flag and no other word
  (`npm audit fix --package-lock-only`); and a literal that a surface detector named on the same line (a scheduled-job key, route,
  CLI flag, queue or task name, alert name, CI job; those names are screened already). Everything else is a value: dotted event
  names (`user.created`), dotted lowercase names (`john.smith`, `redis.cache`, `payments.db`), hyphenated words
  (`payments-retry-batch`), one bare token, plain words, anything after `key=`, `Bearer`, `Basic` or a value-named key. A dotted
  event name or hyphenated word is withheld unless a detector names it. This errs toward withholding. Known limit: a lowercase
  word before a `--flag` in a quoted phrase reads as a command (`"hunter --verbose"`). An uppercase `NAME = "word"`
  assignment is still a config value.
- Prose lines (3.8.0). A whole-file lexer (per language family: Python, C-style, Ruby; since review round 3 its result is used only for Python, JS/TS, Go and C/C++, see above) tracks normal, line-comment, block-comment and every string state across lines (single and double quotes, Python triple strings with any prefix and f-string braces, JS and TS template literals with `${}` nesting, Go raw strings, Java, Kotlin, Swift and Scala text blocks, Rust and C++ raw strings, C# verbatim strings, PHP heredoc and nowdoc, Ruby heredocs, `%q`-style literals and `#{}`). A line is prose only when it is wholly inside a block comment (`/* */`, nested in Rust, Kotlin, Swift and Scala; `=begin`/`=end` at column 0) or a Python docstring (a triple-quoted statement that is the first of the module or follows a `def` or `class` header, with nothing after it). String data after `return`, `=`, `(`, `:`, `+`, `,`, `yield` or `lambda`, a template literal, a raw string or a heredoc is never prose, so `/*` in a gitignore body or SQL hint opens nothing. It fails closed: an unterminated string or comment, an unknown extension, or anything it cannot classify marks nothing for the file and every check there is held as in 3.7.0. Code syntax stays a second guard (a comparison or logical operator, an assignment, a call, a leading statement keyword, a brace or semicolon, a decorator `@name`, a Ruby symbol argument, a bang call such as `authorize!`, an object-literal entry `key: value,`). Regex versus division and JSX (3.8.0): A `/` after the `)` of `if`/`while`/`for`/`with` or after `return`, `typeof`, `instanceof`, `in`, `case`, `delete`, `void`, `throw`, `new`, `else`, `do` or `default` is a regex literal; after another `)`, `]`, a name or a number it is a division; where it is genuinely ambiguous (after `}`, `++`/`--`, `!`, `.`, another `/`, `of`, `yield`, `await`) the rest of the line is lexed both ways and the file is given up unless both end in the same state. JSX files (`.jsx`, `.tsx`) and `.js`/`.mjs`/`.cjs` files holding JSX syntax (`<Tag`, `<>`, `</`) in expression position are given up, a first line `#!` is a line comment in JS and TS (and gives up a C-family file), C and C++ `#include <a/*b>` header names and backslash-spliced `//` comments are lexed exactly (header units, trigraphs and a splice inside a comment opener give up), and in Ruby a multi-line or interpolated `/x` regex, a bare lowercase heredoc id (`<<eos`) and a quoted heredoc id it cannot read are lexed as heredocs or give up. Known limits: shell has no block syntax and is not read; Swift string interpolation and Kotlin `${}` holding a nested quote are not tracked; JSX text or an inline-HTML PHP file makes the lexer give up, so those files are held in full (the safe direction); a docstring that is not the first statement of a module or the first after a header is data, so a check inside it is held; a prose sentence that holds `;`, `=` or `word(` is held too.
- Hostnames in file paths are not screened (`config.local.ts` is not a host); IPs, ids, key shapes and environment resource
  names are.
- A bare integer under a name with no measuring or describing word is not stated, even when it is harmless (`LEVEL = 3`).
- The security-check rule is by code shape and context, not a parser: a check whose operand is only inside a string (`headers['authorization']` aside), a check spelled with a user-defined helper whose name holds no operand word, and a decorator named for neither auth nor a guard are not detected; the topic-word route still marks them security-adjacent.
- Helper-style checks are found by name words: an operand word (token, password, signature, pin, otp, totp, stored, expected) or a constant-time word (`safe_equal`, `timing_safe`) with a validity or permission word (valid, ok, eq, eql, verify, check, match, allowed, allows, permitted, in group); a negated request or session user is an auth check. A few ordinary lines are withheld by mistake (`is_allowed_file(name)`, `len(tokens) == 0`); that is the safe direction. Small ids and personal names inside job or constant names are identifiers, not credentials, and are kept.
- `code` measures only as a status, response, http, exit, error, return or reason code; access, invite, unlock, verification, door, admin, reset and recovery codes are values. A bare integer from 1024 to 65535 under a db, database, redis, cache, queue, host or server name is not stated unless the name carries a unit (timeout, ttl, size, bytes, ...).
- A route piece that is a word followed by 3+ digits or a base64-like token (`sha256sum`, `base64`) can become `:param`; the route is still listed, only that piece is generalised.
- A membership call (`includes`, `has`, `contains`) counts only on a role, permission, scope, policy or grant collection; `tokens.includes(x)` alone is not a check.
- Arithmetic is evaluated for integers, `+ - * / << **` and parentheses only; anything else follows the constant rules as written.
- A user column in a non-system crontab is recognised only for the listed account words (`root`, `www-data`, `nobody`, `daemon`, `postgres`, `deploy`, `app`, `ubuntu`) or a bare word followed by a path, wrapper or interpreter; any other account name is dropped only in `/etc/crontab` and `cron.d` files.
- Wrapper option values are skipped by known flags (`timeout -s`, `nice -n`, `docker exec -it`, `npm --silent`); an unknown flag that takes a value may still be read as the program.
- `gate:gaps` and `gate:coverage` reject a malformed `expected.json` (empty `cases`, unknown keys, an unknown or typo'd `draft`, `stated` or `judge` without a non-empty list) before scoring; they still do not check that a listed value is sensible, only that the case is well-formed.
- `gate:coverage` also requires `draft` on every case, a scored case for every detector kind, and every surface the fixture produces to be expected or listed in `expected.json` `unscored` with a reason; `gate:gaps` requires a case for every fixture gap. It checks completeness, not that the fixture is representative: a new detector shape needs a new fixture line.
