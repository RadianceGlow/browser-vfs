# Browser VFS — Stage 10D Workflow Mapping

D07-B 已实现。19 tokens from CLI_COMMANDS, including variants. Core placeholders retain exact prior identity; application names independent. Shared validation: strict syntax/roles, unique resolution `<Q3>/<Q4>` where applicable, Root allowance only per command; pinned canonical IDs; stale-state policy per WORKFLOW_EXECUTION. Error identity per ERROR_REGISTRY; failure stops with confirmed/unknown effects. This table supplements, never overrides, frozen command semantics.

| CLI | Validation / query | Canonical plan and boundary | Success / failure particulars |
|---|---|---|---|
| `pwd` | validate session cwd | session read, repair invalid cwd to Root | full ParentRef, formatted by CLI, no durable mutation |
| `cd` | Q4 (Root allowed) | session update after unique valid identity | new cwd; failed cd preserves previous valid cwd |
| `ls` | Q4, default cwd, Root allowed | Q2 physical ordered direct children | list, empty success |
| `tree` | Q4, default cwd, Root allowed | recursive Q2 on durable snapshot | physical subtree including target |
| `stat` | Q4 ordinary Node | Q11 = Q1/Q5–Q9 + name and snapshot | aggregate; runtime read unavailable distinguished |
| `resolve` | Q3, expression and cwd | set query only | zero/multiple final candidates success; ID expansion error remains |
| `touch` | creation target, parent Q4 incl Root, name legality | V1 + A1 if named, append-last, single durable commit | new NodeId; duplicate names legal; invalid target/name no Node created |
| `name` | Q4, legal normalized name | A1 if absent / A2 if present | preserves identity; duplicate names legal |
| `unname` | Q4 | A3 if binding exists | absent binding noop |
| `rm` | Q4 ordinary, leaf unless recursive | U10 (V2) / U11 (V3), D04 barriers and commit | all doomed runtimes confirmed closed; non-recursive children ENOTEMPTY; partial close failure retains durable tree/resource |
| `splice` | Q4, target only doomed | U12 (V4), D04 barriers and commit | surviving children keep identity, relative order, resource/runtime; target ends |
| `mv` | Q4 target/parent, cycle check, explicit anchors Q4 | V5 append-last; V6 if explicit slot requires, same transaction | parent & position together; stale slot rejects no placement change |
| `reorder` | Q4 target/anchors, same parent adjacency | V6 exact gap, first/last converted at transaction boundary | satisfied slot noop; invalid/stale rejects |
| `attach` | Q4 ordinary, no Resource, required string | U1/R1 atomically attaches dormant Resource | new ResourceId, exact restoreUrl including empty; already attached EEXIST |
| `detach` | Q4 ordinary, Q5/Q7 | U2/U9, T2/T4 if live, R2 after barrier | resource absent noop; Node preserved |
| `open` | Q4 ordinary, Q5/Q6/Q7/Q8 | U4/T1, exact pending provenance, T3 bind | live noop; dormant materializes; Resource missing rejects; URL no fallback |
| `close` | Q4 ordinary, Q5/Q7/Q8 | U5/T2, T4 event/confirmed reconciliation | dormant noop; live closure confirmed; Resource missing rejects |
| `goto` | Q4 ordinary, Q5/Q7/Q8 | browser activation then window focus, no new Core placeholder | both succeed; partial effect possible; no direct VFS write |
| `config` | registered key, list/get or typed set | `admission.parent` uses Q4 and U13, `display.idLength` validates 1–26 and commits the numeric setting | typed entries, unknown key rejected |

The `--full` flag affects rendering only. Targets and plans use complete IDs at every display width. New node results always show the complete locator. See [CLI_COMMANDS](CLI_COMMANDS.md) sections 1 and 20.

Q3/Q4 notation denotes existing resolver/singleton semantic, not duplicate raw CLI parsing. `rm -r` is a mode, not separate token. `mv --reorder --first/--last` uses first/last current target sequence, explicit PREV/NEXT anchors exclude target. `help` valid standalone for each token, not an Application workflow. Empty source no invocation. Output DTOs use APPLICATION_API and RESULT_ERROR_SPEC; mutations return affected canonical identities (createNode nodeId, attach resourceId, ensureLive resourceId + chromeTabId, other mutations target/owner or typed config identity); no arbitrary additional no-op conditions. Query/command execution and source-safe rendering are separate.
