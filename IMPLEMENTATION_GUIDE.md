# Browser VFS — Stage 10E Implementation Guide, Revision 2

**Audience:** the local coding agent receiving the complete Browser VFS workspace and Git history.

**Mission:** finish the existing Stage 10E implementation, close the independent audit finding, implement the explicitly authorized Random-first NodeId amendment, and revalidate the complete accepted Stage 10 design on both C and W. Deliver a reproducible, reviewable implementation candidate. The agent may act autonomously within the agreed documents and the narrow amendment in section 0; no other product design change is authorized.

This is an execution guide, not a replacement specification. MUST and MUST NOT below are engineering instructions. All agreed project documents remain binding. No item in this guide weakens an acceptance gate. Section 0 records the user-authorized NodeId amendment and its necessary migration exception; synchronize the affected contracts explicitly. All unaffected normative requirements remain binding.

## 0. Revision 2 — current handoff and binding amendments (2026-12-12)

**This is a continuation, not a greenfield implementation.** The reviewed input is `browser-vfs(1).zip`, branch `stage10e/implementation`, HEAD `b1da775cdd6afa2fd15499b593f93045e2cabb94`. The previous design baseline is `cfdd59c`; the first independent review was of `d89c1a3`. The latest local verification tested `3c65261194c6e9cde4b761fd03341cf1a2915fdd`; its successor only added documentation/evidence. Verify these facts against the actual checkout. If a later valid checkpoint exists, preserve it and reassess the pending work. Do not reset or redo completed batches by default.

The user explicitly chose **swapping the timestamp component and randomness component of the Node ID**, following the evaluation of random-first canonical encoding. This guide records that narrow authorized amendment. All other accepted documents remain binding. Update the directly affected normative clauses and acceptance cases before implementing the change, recording the decision and exact delta in `.agent/DESIGN_ISSUES.md`. The old text on standard time-first Node IDs is superseded only for this amendment. Do not use the amendment to revise unrelated semantics or relax existing gates.

### 0.1 Required follow-up sequence

| Batch | Work | Exit condition |
|---|---|---|
| R0 | Resume the existing branch, inspect actual state, read both audit reports, baseline the existing test suite | Actual baseline and evidence recorded; reproduce AUDIT-05 on the unfixed revision (or explain why it is already fixed) |
| R1 | Close AUDIT-05; preserve AUDIT-01–04 | New probe and expanded fault tests pass, including actual browser integration |
| R2 | Record the NodeId encoding amendment, inventory every identity consumer and migration source; implement and validate identity generation, validators, addressing and persistence conversion | ID-G01–ID-G08 pass |
| R3 | Complete C/W and historical regressions, migration restart checks and final acceptance | ID-G09–ID-G10 and all existing gates pass on the final implementation |
| R4 | Update evidence, progress, docs and Git checkpoint | READY_FOR_REVIEW only if all gates pass; no automatic archive |

R1 and R2 may proceed independently with coherent checkpoints; final verification must cover their combined result. Sections 1–13 preserve the original workflow and all mandatory acceptance requirements. The early prototypes and already implemented batches are historical/completed work to verify and reuse, not instructions to replace working architecture.

### 0.2 Independent audit results — baseline evidence, not new verification

Source reports: [first independent review](review-evidence/STAGE10E_REVIEW_REPORT.md) and [second independent review](review-evidence/STAGE10E_REAUDIT_REPORT.md). The original probes and logs are included in the companion ZIP. These reports are retained verbatim as historical evidence, including prior recommendations and limitations. They do not override this revision's authorized amendment.

| Test or check | First review (d89c1a3) | Second review (b1da775) |
|---|---|---|
| Repository direct tests, independent Linux runs | 119/119 | 131/131 |
| Original independent fault probes | 0/3 | 3/3 (unchanged original probes) |
| Combined existing direct tests and original probes | 119 existing passed, 3 new failures | 134/134 |
| Additional AUDIT-05 | Not covered | 0/1 FAIL |
| Alternative source build with system TypeScript 5.8.3 | PASS; existing direct tests repeated | PASS; 134/134 repeated |
| Locked TypeScript 7.0.2 on Linux | BLOCKED, missing Linux native compiler | BLOCKED, same reason |
| Peggy 5.1.1 generated parser | Byte-identical | Byte-identical |
| Lock, parser and complete dist hashes | Match local report | Match local report |
| Local Windows aggregate verification (uploaded evidence) | 14/14 | 14/14 |
| Local Windows Stage 6/7, Stage 8/9, Stage 10 browser tests | 13/13, 8/8, 21/21 | 13/13, 8/8, 24/24 |
| Local Windows G7 and C/W native flows | 6/6 each | 6/6 each |
| Independent real MV3/browser/native replay | Not completed | Not rerun; managed-policy restriction |

The second review executed 134 distinct existing/original-probe tests against both the uploaded build and an independent alternative build; this is not 268 distinct tests. Browser PASS counts above are local Agent records, not independent Linux results. The previous READY_FOR_REVIEW report is historical. Current recommended status is IN_PROGRESS (AUDIT-05 open and authorized identity amendment not implemented). No new product test was performed by producing this guide.

| Finding | Disposition on b1da775 | Required action |
|---|---|---|
| AUDIT-01 | CLOSED, original probe PASS | Preserve exact late-create settlement, no retry/close/rebind, independent Admission; permanent unresolved create remains Stage 12 boundary |
| AUDIT-02 | CLOSED, original probe PASS | Preserve bounded 1500 ms best-current read, unavailable, owner revalidation and queue progress |
| AUDIT-03 | CLOSED, original probe PASS | Preserve valid structured failure and EffectReport even before cwd validation; distinguish genuine transport loss |
| AUDIT-04 | CLOSED, registry tests PASS | Preserve centralized typed config registry |
| AUDIT-05 | OPEN, independently reproduced | Fix nonessential post-binding observation blocking the user workflow; see 0.3 |

### 0.3 AUDIT-05 — observation isolation (existing D03/D05 contract)

At `b1da775`, `src/runtime/materializer.ts:95–109` awaits `Promise.allSettled` for recovery replay and presentation refresh after actual Tab and valid binding are confirmed. `src/observation/presentation-service.ts:17–30` awaits `chrome.tabs.get` without a bound. The shared Application queue (`src/application/application.ts:47–48`) remains occupied. `allSettled` handles rejection, not a promise that never settles. The defect existed in d89c1a3; it is not a regression caused by the first four fixes.

The independent probe holds the second tabs.get after successful verification of binding 20, then dispatches `touch survivor`. After 5.2 seconds the measured values were `opened=false, other=false, confirmedBinding=20, heldPresentation=true, tabGetCalls=2`. Both commands succeeded after releasing the held read. This is deterministic fault injection, not evidence of the occurrence rate in actual Chrome. The 5.2-second probe threshold relates to the prior 5-second runtime verification bound, not a newly frozen product timeout.

- Preferred solution: decouple nonessential observation work from completion of the confirmed open and from the user-command queue. Use bounded observation operations and independent error handling. A bounded approach is acceptable only if it satisfies all D03/D05 behavior and the probe; do not reintroduce dependency on navigation success.
- Keep exact ResourceId/TabId ownership and binding checks, recovery promotion policy, monotonic/ordered observation semantics, and normal eventual observation processing. A late observation after detach/rebind must not mutate another Resource. Do not revoke confirmed bindings, rewrite confirmed effects to unknown, silently swallow significant diagnostics, replay user operations, or invent new recovery policy.
- Test delayed and never-settling presentation reads, delayed recovery replay, rejection, unrelated user command progress, stale ownership and late observations, plus normal replay/refresh. Include real MV3 fault-injection coverage using the existing authorized local harness. Worker-crash recovery and durable observation journals remain Stage 12 scope.
- Install the unchanged supplied probe at `tests/stage10/reaudit-observation.test.mjs` (the companion bundle contains that path). Run `npm run build` then `node --test tests/stage10/reaudit-observation.test.mjs`. Preserve the test's assertions in permanent regression. Retain existing AUDIT-01–04 gates and rerun original probes; any mechanical fixture adaptation after the ID encoding amendment must preserve the original fault and expected effects. Document such adaptation, never silently weaken an assertion.

### 0.4 Authorized NodeId amendment — Random-first ULID encoding

The canonical NodeId is now the **16-character randomness component followed by the 10-character timestamp component**, using the same 128-bit ULID payload and uppercase Crockford Base32 alphabet. Swap whole components, not individual characters. This is a project-defined encoding of a ULID payload, not a standard time-first ULID string. Use the new canonical representation consistently in durable storage, Core, Application, CLI, UI, error details, effects, and internal Node references. No permanent display-only transformation or second identity/alias system.

```text
Legacy ULID:    01K4B6YVBJ | 7F6CQJDCAMQEVXK2
Canonical Node: 7F6CQJDCAMQEVXK2 | 01K4B6YVBJ
Full locator:   @7F6CQJDCAMQEVXK201K4B6YVBJ
Short locator:  @7F6CQJ
```

Reference encoding/decoding (illustrative, not an implementation mandate):

```ts
// u has already been validated as a standard canonical ULID.
const encodeNodeId = (u: string) => u.slice(10) + u.slice(0, 10);
// n has already been validated as a canonical random-first NodeId.
const decodeNodeId = (n: string) => n.slice(16) + n.slice(0, 16);
```

| Contract | Required result |
|---|---|
| Canonical length and alphabet | 26 uppercase Crockford Base32 characters, 16 random + 10 timestamp; no new separators |
| Canonical validator | `^[0-9A-HJKMNP-TV-Z]{16}[0-7][0-9A-HJKMNP-TV-Z]{9}$` plus exact length 26 (reject final newline and all extra code units); timestamp high character is index 16, not index 0 |
| Generation | Preserve cryptographic 80-bit randomness and 48-bit time encoding; validate generation and reversible conversion; existing uniqueness/no-reuse policy retained |
| Identity | Stable across rename, movement, attachment, lifecycle; migration is a one-time encoding change of the same logical Node, not creating a new Node |
| Ordering | No chronology inferred from the new lexicographic ID order. Preserve physical sibling total order during migration, including old equal-orderKey ties |
| Prefix resolution | Existing `@ID` syntax; global prefix expansion with existing normalization, candidate cardinality, errors and traversal rules; full canonical IDs still authoritative |
| Display | Retain `display.idLength` 1–26, default 6, fixed prefix, `--full`, full ID for node creation, and current no-ellipsis behavior. Short IDs may be ambiguous; no auto-extension or new display setting is authorized |
| Other identities | This revision is scoped to NodeId. ResourceId, OperationId and requestId retain their existing standard ULID encoding. Keep distinct validators/schema roles; do not globally change createUlid or a shared validator |

The Node-only scope is a conservative engineering interpretation of the user's NodeId request; it intentionally does not broaden the decision to Resource/Operation/request identities. `RESOURCE_SPEC.md` currently states that NodeId and ResourceId use the same representation: synchronize that specific clause to reflect the distinct encoding rules while preserving their independent identity domains. If a broader identity format change is desired, obtain explicit approval. Preserve existing ResourceId display behavior, including the use of the same length setting where already specified.

A 6-character Node prefix now uses 30 random bits. This improves discrimination, not guaranteed uniqueness. Keep `EAMBIGUOUS` and full-locator resolution; do not add suffix locators, `@^`, hashes, aliases, dynamic shortest-prefix policies, new flags or commands. For internal references continue using complete NodeId values.

### 0.5 Mandatory implementation inventory and migration

Observed source at b1da775 shares `createUlid`, `isCanonicalUlid` and DTO `id` across different identities. `src/vfs/tree-core.ts` sorts siblings by `(orderKey, id)`; old equal keys can reorder if IDs alone are replaced. Addressing uses global `startsWith`; CLI and launcher already slice leading digits. Physical DB version 2 contains `nodes`, `nameBindings`, `resources`, `presentation`, `settings`; logical DurableState version is 1. Legacy `chrome.storage.local` import is present. Session bindings/pending records use ResourceId. Confirm this inventory in the actual checkout; it is not exhaustive.

| Area | Required inspection / change |
|---|---|
| Generator and domain | `src/domain/ulid.ts`, `src/domain/types.ts`, `src/domain/invariants.ts`, `src/vfs/tree-core.ts`, `src/vfs/core-service.ts`, `src/admission/tree-service.ts`, `src/workflow/plan.ts`: Node creation in both explicit and automatic admission paths; keep other ID generation separate |
| Addressing and schemas | `src/addressing/resolver.ts`, `src/protocol/{api,errors,target}.ts`, config registry, every typed Node/Resource/request/operation ID field, ParentRef, error details and effects; validate according to semantic role, not one shared ULID pattern |
| Persistence and coordination | `src/storage/{indexed-db,durable-store,session-store}.ts`, background startup, read/commit/lifecycle services, pending work, config reference repair; migrate keys and all Node references |
| Presentation and harness | `src/cli/session.ts`, `src/ui/popup.ts`, terminal/hosts, diagnostic helpers, fixtures, test hardcoded IDs, protocol tests, documentation examples; maintain prefix and full ID behavior |

Migration is part of the authorized encoding implementation. Design it as a **versioned, atomic, one-time conversion** of the existing stored graph. The recommended physical mechanism is an IndexedDB v2→v3 upgrade transaction with a persisted encoding/version marker (precise physical/logical version strategy is an implementation choice within this narrowly authorized migration). No unrelated schema evolution is authorized. In particular:

1. Inspect and validate the old state using legacy rules before transforming. Build a complete deterministic old→new map before writing. Compute new keys and references from the original state, not incremental in-place replacement: old and new string sets may overlap even though the mapping is bijective. Preserve original timestamps, names, Resource IDs, RecoveryState (including invalid/empty exact strings), Presentation, settings and all unaffected fields.
2. Rewrite `nodes` key/id and parent references, `nameBindings` key/nodeId, `resources.nodeId`, `selectedAdmissionParent`, and any additional persisted NodeId references found in actual sources. Root remains Root. Preserve sibling order exactly; if equal `orderKey` ties would change order under the new ID comparator, preserve the old ordered sequence by controlled orderKey reassignment for affected siblings. Do not recreate Resources, Tabs, or Nodes as lifecycle actions. Validate cardinalities and referential invariants before committing.
3. Write the transformed graph and the durable encoding/version marker in the same transaction, with abort preserving the old valid state. On repeat initialization of new data do not transform again. Handle fresh empty installs, existing v2, legacy v1/legacy storage.local import and the supported historical migration paths. Preserve any existing migration guarantees. Do not use syntax alone to detect legacy versus new IDs: the two string languages overlap. Never guess or use URL/name heuristics. If mixed/corrupt data cannot be interpreted safely, report a structured integrity/persistence failure and stop affected work; no destructive reset.
4. Fence initialization/upgrade from normal Admission, commands and observations; prevent old contexts or in-flight canonical references from writing against the new namespace. Handle blocked upgrades and restart safely. Coordinate with active bindings and pending operations: preserve valid existing ResourceId-based session correlations where the platform retains them, and follow existing startup reconciliation rules when session state is lost. No synthetic rebinding or tab closure solely for migration. Reinitialize obsolete document-local Node references through the existing Session boundary; prove behavior with actual extension upgrade/restart. This is a migration boundary, not a new Stage 12 persistent operation journal.
5. Previously copied full and short Node locators are not generally valid in the new encoding. Explicitly communicate the breaking change and document conversion of old full IDs (prefixes cannot be converted without the original full ID). Provide a safe backup and deterministic conversion/recovery procedure or exportable old→new map for the user before migrating actual user data; do not expose raw private browser data in Git. No automatic legacy/new dual matching, because the same input can denote different nodes. A manually supplied old string can coincide with a valid new locator; the resolver cannot reliably distinguish it by syntax. Close/reopen incompatible old clients and prevent stale messages from silently retargeting. Test these risks. Never claim old saved addresses are preserved by the migration.
6. Migration fixtures must cover interrupted/aborted upgrade, repeat upgrade/restart, and realistic populated state; use isolated profiles and real IndexedDB/Chrome for required integration evidence. Test-only migration helpers are allowed, but the production path must actually run through the ordinary startup/upgrade entry.

Synchronize affected normative documents (inspect all occurrences, including `NODE_SPEC.md`, `RESOURCE_SPEC.md`, `TREE_SPEC.md`, `ADDRESSING_SPEC.md`, `CORE_PROTOCOL.md`, `PERSISTENCE_MODEL.md`, CLI and Application/Result/Workflow documents, implementation specs, README, `.agent/ACCEPTANCE.md`). Amend only relevant identity representation/compatibility assertions and explicitly document migration exception to the unchanged immutability invariant. Keep the exact 19 commands, B01–B08, Error code/type registry, C/W architecture, and all non-identity behavior. Update the existing display amendment text to refer to canonical NodeId prefix; do not roll back the previously implemented display amendment (its original user authorization is recorded locally and was not independently verified by the audits).

### 0.6 Additional mandatory acceptance gates

These are supplemental IDs, mapped into the existing acceptance matrix; they do not replace any existing gate. Before implementation record them in `.agent/ACCEPTANCE.md` and traceability. No new test is claimed PASS yet.

| Gate | Required evidence |
|---|---|
| AUDIT-05 | Original probe passes; independent user command progress with held observation, normal and late/stale observation regressions, real MV3 delayed observation injection |
| ID-G01 Encoding | Fixed known vectors, exact round-trip of standard payload, boundary timestamps 0 and 2^48−1, high characters 0–7 at index 16, strict length/case/alphabet validation incl trailing newline; seeded random payloads, same-timestamp generation, no loss of entropy |
| ID-G02 Identity roles | All explicit and automatic Node creation routes use new encoding; Resource, operation and request IDs stay unchanged; role-specific DTOs, errors, effects and config references; reject malformed values, including cases accepted by the wrong role's validator where the languages differ |
| ID-G03 Addressing | 0/1/many prefix match across full tree, case normalization, full ID exact match, collisions at short length, constrained components and traversal; unchanged errors; no legacy heuristic matching |
| ID-G04 Display | CLI, launcher, `pwd/ls/tree/stat/resolve`, creation result, error candidates and relevant effects use correct prefixes/full IDs; `display.idLength` boundaries, `--full`, shared C/W setting, no new syntax; copied current unambiguous locator resolves the same Node |
| ID-G05 Populated migration | Actual legacy v2 fixture, nested named/unnamed and duplicate-name nodes, equal order keys, resources/observations, empty/invalid recovery strings, nonroot admission parent; compare graph isomorphism via mapping, full field preservation and sibling order; old/new key overlap fixture; no orphans |
| ID-G06 Migration safety | Atomic injected abort and restart, version marker consistency, blocked upgrade, old-context fencing, fresh installs, supported v1/legacy import, no double conversion, corrupted input fails safely; backup/conversion instructions |
| ID-G07 Runtime and sessions | Real extension upgrade/restart from populated fixture, resource identities unchanged, no unintended Tab creation/closure/rebind, session reconciliation per existing contract; stale canonical references handled safely; live and dormant states and C/W independent cwd |
| ID-G08 Cross-layer invariants | Rename/move/reorder/touch/splice/rm/attach/detach/open/close/goto/config, invariant checks, failure effects, admission and reference repair use canonical identities throughout, preserve old gates unaffected by encoding |
| ID-G09 Real product paths | Both C and W, actual Chrome all required command variants and native flows, full/short locator use and migrated graph checks through actual frontend; no mock-only substitute |
| ID-G10 Final regression/evidence | Locked clean build, full `verify:stage10`, original audits and all new tests on one final revision, reproducible migration, updated contracts and coverage matrix, accurate evidence hashes and final handoff |

Record actual counts rather than targeting the old 131/134 counts. The prior 14/14 aggregate record is not evidence for the new candidate. If the existing aggregate does not include new regression/migration gates, extend it or document and execute a mandatory companion verification sequence. Preserve AUDIT-01–04 and all still-applicable Stage 1–9 gates; old time-first NodeId fixture expectations are superseded solely by this explicit amendment. Never merely replace strings in tests without preserving their original assertions.



## 1. Read the workspace before changing it

Read the following in the indicated groups. Follow cross-references and read any other applicable specification before implementing its behavior. Do not rely on this guide's summaries alone.

| Group | Required reading |
|---|---|
| Mission and decisions | [README](README.md), [Stage 10 plan](docs/STAGE10_PLAN.md) |
| Core and domain | [Core protocol](docs/CORE_PROTOCOL.md), [Node](docs/NODE_SPEC.md), [Tree](docs/TREE_SPEC.md), [Addressing](docs/ADDRESSING_SPEC.md), [Resource](docs/RESOURCE_SPEC.md), [Resource structure](docs/RESOURCE_STRUCTURE.md) |
| Integration and persistence | [Runtime binding](docs/RUNTIME_BINDING.md), [Admission](docs/ADMISSION_COORDINATION.md), [Lifecycle](docs/LIFECYCLE_POLICY.md), [Observation](docs/OBSERVATION_PROJECTION.md), [Persistence](docs/PERSISTENCE_MODEL.md) |
| CLI | [Vocabulary](docs/CLI_VOCABULARY.md), [Commands](docs/CLI_COMMANDS.md), [Grammar](docs/CLI_GRAMMAR.md), [Session](docs/CLI_SESSION.md) |
| Stage 10 application and execution | [Application API](docs/APPLICATION_API.md), [Result/Error](docs/RESULT_ERROR_SPEC.md), [Error registry](docs/ERROR_REGISTRY.md), [Workflow execution](docs/WORKFLOW_EXECUTION.md), [Workflow mapping](docs/WORKFLOW_MAPPING.md) |
| Stage 10 implementation architecture | [Language architecture](docs/LANGUAGE_ARCHITECTURE.md), [Interaction host](docs/INTERACTION_HOST.md), [Core implementation](docs/VFS_CORE_IMPLEMENTATION.md) |
| Acceptance and history | [Acceptance](.agent/ACCEPTANCE.md), [Implementation validation](docs/IMPLEMENTATION_VALIDATION.md), [Iterations](.agent/ITERATIONS.md), [Changelog](.agent/CHANGELOG.md), [Historical environment](.agent/ENVIRONMENT.md) |

Inspect `src/`, `tests/`, `tools/`, `public/`, `package.json`, `tsconfig.json`, and the Git history. The implementation is a starting point to reconcile with the agreed documents, not an alternative source of product semantics. Files under `docs/idea/` describe deferred ideas, not authority to implement them now.

### 1.1 Authority and discrepancies

- The accepted detailed specifications define the product. The Stage 10 plan indexes the accepted decisions; it does not override the detailed specifications. `.agent/ACCEPTANCE.md` defines mandatory acceptance; this guide organizes execution. Historical records describe what was done, not what must be done now.
- Apply explicitly documented amendments, including section 0's Random-first NodeId encoding, the implemented display.idLength/--full amendment, Stage 10A's explicit recovery-string policy and the Stage 10 plan's preserved Stage 5 post-create binding-failure policy. Do not invent a precedence rule for unresolved contradictions.
- If current code, a test, a summary, an external API or this guide conflicts with an accepted contract, investigate and satisfy the contract. If two applicable accepted requirements genuinely conflict, or an external fact makes a contract infeasible, record a design issue with evidence and request an explicit decision before changing that behavior.
- Do not silently edit normative wording, weaken gates, redefine errors, or treat historical PASS as current evidence. Mechanical implementation choices and factual engineering/status records may be updated within the contract. Changes to agreed semantics, including a purported clarification that changes behavior, require explicit user approval.

## 2. Scope and autonomy

### 2.1 Required scope

Complete E01–E09 in `docs/STAGE10_PLAN.md`, with all modes of the 19 assigned tokens:

| Batch | Commands |
|---|---|
| E07.1 | `pwd cd resolve ls tree stat` |
| E07.2 | `touch name unname` |
| E07.3 | `mv reorder` |
| E07.4 | `attach detach open close goto` |
| E07.5 | `rm splice config` |

Implement the shared typed Application/Workflow/Result boundary, generated static parser and project-owned vocabulary/grammar/registry, independent document-local CLI sessions, safe rendering, and both selectable hosts. Fix the known E08 gaps and any discovered contract violations. Preserve all unaffected Stage 1–9 behavior.

### 2.2 Out of scope

No additional CLI tokens, flags, configuration keys, Core placeholders, durable domain schema changes, Node/Resource types or changed identity/lifecycle rules beyond the existing display amendment and the narrowly authorized NodeId encoding and migration in section 0. Do not implement Stage 11 Tree UI or push invalidation, Stage 12 durable journal, cross-restart replay/exactly-once, automatic compensation/retry, or broader recovery work. Node Timeline, Orphan Resource, scripting, pipeline, expansion, and new addressing/Unicode policies remain deferred. Do not remove existing supported behavior to simplify the work. Keep explicit user intent and automatic policy separate.

### 2.3 Agent autonomy

The agent MAY choose compatible internal algorithms, module layout, helper names, implementation sequence, test tooling, dependency versions, build wiring, and concrete synchronization mechanisms; install necessary development/test dependencies within local permissions; investigate external APIs; write tests and experiments; fix code and harness defects; refactor without changing contracts; and make local Git checkpoints. Choose a generator within E05-C1 after its prototype passes (Peggy first candidate); retain project-owned grammar and registry.

The agent MUST NOT unilaterally revise any agreed document's requirements, switch to a different architecture (including hand-written parser B or a single host), add a product feature, change public contracts, alter error mappings, weaken a test's required behavior, or change the durable domain schema beyond the authorized encoding migration in section 0. If such a decision becomes necessary, use section 10. Ordinary implementation decisions do not require per-step user approval. Do not request approval merely because a task is difficult.

## 3. Phase 0 — Baseline and environment preflight

Expected handoff: the current implementation branch at `b1da775cdd6afa2fd15499b593f93045e2cabb94` (or a later valid checkpoint). See section 0 for the audit baseline and pending tasks. The original design commit `cfdd59c` remains the comparison point, not a reset target. The second reviewed archive had a clean worktree and the completed implementation; the original GUIDE was absent. This revision may arrive as a new root file, together with independent reports and tests. Preserve existing changes and verify all facts against the current checkout. Reconcile factual housekeeping only after verifying the diff; escalate unapproved semantic discrepancies.

1. Record actual branch, full HEAD, tracked/untracked changes, relevant diff and Git integrity. Inspect the current archive, not an assumed clean baseline. Create or resume a local `stage10e/implementation` branch without rewriting history or losing existing changes. Record the starting checkpoint and any pre-existing edits.
2. Inventory actual tools and permissions: OS, Node/npm/TypeScript, Git, package installation and lockfile support, Chromium/Chrome version and MV3 loading, extension API access, CDP or equivalent, local fixture server, fresh profiles, headed browser, input injection, screenshots, process control, worker termination and full browser restart. Record results in `.agent/ENVIRONMENT.md` or a linked current environment record, preserving historical data.
3. Verify tools by running small tests, not only by locating executables. In particular: launch an isolated headed test browser, load a local fixture, exchange browser automation messages, load a minimal MV3 extension, exercise a real keyboard shortcut and pointer click, verify observable browser state, capture a screenshot, terminate and clean up. Test a genuine browser user gesture for Side Panel in Phase 1B. Check timeout and cleanup paths.
4. Run the existing regression entrypoints (below), recording actual results. Separate baseline defects, intentional specification deltas, harness problems and environment blockers. Do not require a historically broken baseline to be artificially marked PASS before investigating it; preserve evidence and fix defects in the relevant batch.

Existing commands (inspect `package.json` for actual entrypoints):

```sh
npm run typecheck
npm run build
npm run test:core
npm run test:stages45
npm run acceptance:stage7
npm run acceptance:stage89
npm run acceptance:human
```

`npm run validate:current` aggregates the historical regression suite; use individual commands if the aggregate exceeds a process/tool budget. The full set still has to run. Existing `npm run acceptance`, `npm run experiment:new-tab-ui`, and `npm run experiment:parent-signal` are useful focused entrypoints. Historical counts are not targets; account for all applicable gate IDs and assertions.

### 3.1 Portable toolchain, safe environment

The local host does not have to reproduce the previous Linux sandbox. Existing CDP, Xvfb, `tools/x11_input.py`, and fixture scripts are reusable; platform-appropriate automation (e.g. CDP/Playwright plus OS input) is permitted if it preserves the test's observation and interaction requirements. Check the actual browser executable, environment and privileges rather than assuming historical paths. Pin the selected generator and build dependencies with a lockfile; record install/build prerequisites and reproducible commands, including local/offline build with prepared dependencies as required by `LANGUAGE_ARCHITECTURE.md`.

Use a dedicated browser/profile and synthetic local fixtures, never the user's everyday browser data. Do not weaken enterprise/security policy or execute historical `tools/prepare-validation-env.sh` / `tools/restore-validation-env.sh` blindly: these scripts are specific to the previous environment. Use an authorized test browser that allows loading the extension. If policy prevents loading, report it as a blocker rather than bypass it. Do not grant broad permissions merely to make tests pass.

Every subprocess, input injection, browser readiness wait, CDP request, event wait and teardown must have a bounded timeout and diagnostic output. Inspect the old Xauthority and synchronous input helper assumptions. On Linux, use an isolated display and appropriate authentication. A hung input helper is a harness failure until proven otherwise. Use `finally` or equivalent cleanup for browsers, displays, servers and profiles created by tests, and do not kill unrelated processes. Keep experiments independently runnable; avoid one indivisible long test. Record any residual resources or cleanup failures. Add a portable preflight command if useful, without automatically changing security policy.

## 4. Phase 1 — Risk-first empirical validation

Two independently runnable prototypes precede implementation that depends on them. For this continuation, reuse the completed prototypes and their versioned evidence; rerun affected checks and the final full verification, rather than replacing the established tooling. A prototype PASS establishes feasibility, not final product acceptance. Preserve scripts, exact tool versions and actual observations; use official API documentation as supporting reference and real execution as evidence. The supplied `chrome-extension-api-reference.zip` is external research material; do not copy it or an API documentation collection into the workspace or Git.

### 4.1 Phase 1A: Parser Generator (E05-C1)

Read `LANGUAGE_ARCHITECTURE.md`, `CLI_GRAMMAR.md`, `ERROR_REGISTRY.md` and the relevant acceptance clauses. Start with Peggy. Create a minimal executable grammar, engine adapter and deterministic prototype tests. Demonstrate:

- Exact B01–B03 lexical behavior: only SP/TAB/LF/CR separate; literal single quotes; complete JSON-style double-quote escapes; unquoted backslash; adjacent fragments and explicit empty arguments; rejection of the specified invalid input including raw C0 inside double quotes. Preserve UTF-16 code units, including unpaired surrogates, without normalization/trim. Full input is consumed; empty input is no invocation.
- Project-owned decoded tokens and zero-based half-open UTF-16 SourceSpan; exact lexical error types at the first violation, with no free-text exception classification. Test EOF, malformed Unicode escapes, raw control characters, and supplementary/unpaired surrogate offsets. No engine-specific API leaks.
- Safe quoting round trip for arbitrary JS strings (deterministic cases and seeded randomized cases), with no execution of input as code. Validate B04–B08 separately in the registry/session/output layers; the generator need not implement command-specific semantics itself.
- Pinned generator, reproducible generation, static ESM with an explicit adapter/types, correct packaged output and actual import/parse within an MV3 extension under CSP. No runtime grammar compilation, eval or shell expansion. Verify reproducibility in a clean checkout with prepared dependencies; do not count a Node-only parse as MV3 evidence.

On failure, investigate within C1 and test a compatible alternative generator if needed. Do not relax Grammar to fit a tool or silently switch to B. Record selected version, decision rationale, reproducible commands, expected/actual outputs and any remaining failures. Before claiming S10.E5 PASS, run all its product gates, not just this prototype.

### 4.2 Phase 1B: Interaction Host / Runtime experiment (E06, D03)

Use a minimal MV3 test extension and isolated profiles to observe behavior without committing new domain semantics. Read `INTERACTION_HOST.md`, `WORKFLOW_EXECUTION.md` and existing admission/runtime specifications. Record actual event order, returned IDs, document identity, window type, URL observations, error/absence facts and browser version. Test at least:

| Experiment | Observation required |
|---|---|
| C open/close and shortcuts | actual user gesture and API call context; document lifetime on hide/show, tab switch, close/reopen and window change; whether any ordinary Tab is created |
| W creation and reuse | `windows.create` popup result, returned Tab/Window IDs, exact dedicated URL, inventory and onCreated/onCommitted/focus/removal order; resize and focus; repeated/rapid launch and explicit New Window |
| Provenance | ordinary popup and external tabs vs internal W; simultaneous host creation and Resource creation; explicit materialization of the same workspace URL; navigation away; exact identity and pending completion/failure |
| Window policy | normal vs popup/incognito inventory; C associated normal window, W last-focused eligible normal window, stale destination, no normal window; direct normal-window creation without extra blank tab; background tab creation and cross-window activation/focus |
| Restart | actual MV3 worker stop/wake with same browser session; full browser exit/restart with retained test profile and restored W; current inventory and loss of session provenance |
| Runtime effects | exact recovery strings passed to API (including empty/unparseable); actual API interpretation/rejection, created-Tab identity, close/absence verification, activation then focus; distinguish observed facts from injected failures |

For non-deterministic interleavings and failures, combine real observations with deterministic mock/fault tests later. Do not claim that an externally observed behavior occurred when it was only simulated. A failed API assumption must be documented; find a compliant implementation or raise a design issue, as the historical Stage 6 opener-provenance investigation did. Full H-G01–14 and supplemental product tests remain mandatory.

## 5. Phases 2–4 — Implementation roadmap

Use the follow-up batches R0–R4 in section 0 for current work. The original roadmap below remains the complete coverage baseline. Use risk-first experiments, minimal shared infrastructure, then vertical slices for remaining changes. The following sequencing is a recommended dependency plan, not a new product contract. Work may overlap or be split into smaller batches; do not wait for an unrelated blocker. Every completed batch must have executable exit evidence, not only files or declarations.

| Batch | Required work | Principal exit evidence (official gates in section 8) |
|---|---|---|
| B0 / E01–04, E05 foundation | Shared typed DTOs, Result/Error/EffectReport, registry, facade, query adapters, planner/executor and coordination foundation; generated parser + option registry + intent builder/help | typecheck/build, DTO shape/role rejection, registry consistency, parser prototype, executable grammar/mode tests; demonstrate no effects on invalid/help/empty |
| B1 / E07.1 | `pwd cd resolve ls tree stat` | complete session/query path, physical ordering, canonical resolution/set vs singleton, coherent read model, unavailable vs dormant, cwd repair |
| B2 / E07.2 | `touch name unname` | atomic named creation, unnamed creation syntax, naming and identity invariants, abort/no-op cases |
| B3 / E07.3 | `mv reorder` | default/first/last/between modes, exact gap, cycle checks, atomic parent+slot, stale conflict |
| B4 / E07.4, E06 integration | `attach detach open close goto` and window/host coordination | exact string preservation, automatic policy regression, runtime barrier/failure effects, verified destination and exact creation provenance |
| B5 / E07.5 | `rm splice config` | leaf/recursive modes, all-runtime barrier and fail-stop, atomic final durable group, reference repair, config modes, splice survivors and session recovery |
| B6 / E06 full integration | shared frontend, Launcher, C and W, transport and safe output | all 19 commands through each real host, H-G01–14 and supplemental tests, human flows |
| Final / E09 | complete verification, coverage audit and handoff | all mandatory gates on the same final implementation, no unresolved correctness blocker |

### 5.1 Cross-layer implementation rules

- Use the project-owned syntax model, generic invocation grammar and static Command Registry. Quoted option strings remain options before `--`; do not introduce automatic shell features, coercions or flag values. Keep creation-target parsing distinct from ordinary addressing. `touch /` and `touch A/` are valid unnamed creation; `touch ""` rejects; `attach A ""` is valid, omission rejects. All details follow the agreed grammar and commands.
- Keep CLI/GUI, Application intents and opaque Core identities separate. Use typed `query`/`execute` with request/response correlation and runtime validation of messages, trusted caller/source context, distinct canonical identity/address forms, and the agreed Session boundary. No UI direct writes to storage or Core; constrain the legacy diagnostic bridge to the same coordinator or internal-only use. Do not introduce another authoritative state store.
- Preserve `ERROR_REGISTRY.md` type-to-code mapping, typed details and deterministic detection order. Public Result is typed; exceptions are adapted at the proper boundary. Commands (success/no-op/failure) carry EffectReport, queries do not; interaction errors/help/empty input are not executed commands. Confirmed effects only after corresponding evidence; unknown is not no-effect. Lost transport response is independent of Application failure; do not auto-replay.
- Preserve read-only durable snapshot plus bounded best-current runtime read models. Runtime unavailable is not dormant. `admission.parent` is the only public config key and retains the existing authority. Preserve document-local cwd and its identity/recovery semantics; no durable cwd, implicit sharing or migration between hosts.
- Use a single authoritative durable writer and compound atomic transforms, including named touch, explicit-position mv, attach and final destructive groups. No Chrome await inside an IDB transaction; no writer lock while waiting for external events. Serialize user workflows across hosts, coordinate events independently, pin canonical targets, reserve/revalidate affected topology and bindings, release reservations on every outcome, and reject stale conflicts without silently retargeting or widening the doomed set. Keep unrelated events and prove no deadlock waiting for `onRemoved`.
- Preserve D03/D04/D06: exact `open` input, confirmed live only after binding; actual closure plus unbinding for `close`; activate then focus for `goto`; deterministic sequential runtime teardown and fail-stop before the final durable destruction group. Preserve Stage 5 post-create binding failure: no automatic close/retry/rebind; original Resource retained; confirmed unmatched created Tab eligible for independent admission. Unknown binding commit retains exact correlation until safely resolved. Do not confuse independent admission/presentation failure with the user command's effect.
- Use `INTERACTION_HOST.md` H00–H09 precisely. Separate host creation provenance from Resource materialization; existing exact binding/materialization precedence; startup classification by exact dedicated workspace URL plus popup type when session provenance is absent; no blanket popup/extension URL exclusion or heuristic rebind. Verify source-associated eligible normal window, otherwise last-focused eligible normal window/fallback; directly create normal window when none exists. Existing-window `open` is background, `goto` activates/focuses. Both hosts share frontend/parser/client, with distinct document-local sessions. H02 shortcut behavior is as specified (optional separate shortcuts, not additional CLI commands); honor actual user gesture requirements.

### 5.2 Known E08 gaps — repair in relevant batches

Treat the list in `STAGE10_PLAN.md` section 3 as the starting audit, not an exhaustive inventory. In particular inspect:

| Existing path | Required correction |
|---|---|
| `src/domain/invariants.ts` | remove explicit recovery URL parse restriction, audit related paths, preserve automatic URL policy |
| `src/vfs/core-service.ts` | compound atomic touch/move operations through existing durable authority |
| `src/lifecycle/lifecycle-service.ts` | sequential precise runtime confirmation, single final resource/reference/tree transaction, no partial durable destruction |
| `src/runtime/materializer.ts` | normal-window filtering, background create/direct normal-window path, structured effects and failure/correlation |
| `src/admission/coordinator.ts` | internal-host classification, pending host provenance, cold-start and race handling |
| `src/background/service-worker.ts`, `src/chrome.d.ts` | typed public messaging, coordination of mutation paths, necessary Chrome APIs |
| `package.json`, `tools/build.mjs`, frontend | pinned generator/build packaging and shared CLI hosts |

Do not allocate a new Core identity or change IndexedDB v2 to solve these gaps. Verify code reality before modifying. Add regression tests for each fixed defect, including failures that prove the transaction boundary rather than merely final happy-path state.

## 6. Iteration loop

Repeat until every mandatory gate passes or remaining work is genuinely blocked.

1. Select a ready task. Record its accepted spec sections, scope, affected gate IDs, dependencies, planned tests and regressions. Read the relevant source and historical evidence.
2. Establish executable assertions (or a minimal experiment for external facts); implement the smallest coherent change that fulfills the whole selected contract. Keep cross-layer slices runnable. Avoid unfinished public stubs that pretend to succeed.
3. Run typecheck/build and focused deterministic tests, then appropriate property, integration, fault, real-browser and human-flow tests. Use actual durable/session/browser state, error identity and effect reports as oracles, not only text output or a successful API response.
4. Diagnose failures. Fix code or harness, rerun the affected tests, and record the original failure and successful verification if fixed. If the contract is contradicted, follow section 10. Preserve unaffected regressions.
5. Review the diff for spec deviations, invariant violations, untrusted input handling, failure paths, timeouts and cleanup. Update progress, gate matrix, iteration/evidence records and changelog; checkpoint a coherent increment. Then select the next ready task without waiting for per-batch approval.

Rerun affected gates after any code, dependency, harness or environment change that may invalidate evidence. A previous PASS becomes stale when its implementation or test conditions change; record this and mark it pending for rerun. Do not cherry-pick green outcomes from different product revisions to claim final acceptance.

## 7. Test architecture and failure cases

| Test level | Required use |
|---|---|
| Typecheck / build | every code increment; final clean generation and packaging |
| Deterministic unit / contract | parser, options, role/DTO validation, errors, query models, core and workflow |
| Seeded property / invariant | UTF-16 quoting, naming/addressing and topology, invariants after mutations; record seeds and reproduce failures |
| Service / integration / fault | durable aborts, binding and Chrome failure mocks, deterministic interleavings, effects, transport loss |
| Actual MV3 Chromium | external API/event/identity facts, storage, runtime lifecycle, admission, host behavior, real restart |
| Headed human-style | browser toolbar, native Side Panel, keyboard/mouse, gesture, focus, windows, representative CLI flows on C and W |
| Full coverage / regression | final accepted design, every command mode, all mandatory existing and new gates |

Tests may use controlled fixtures and diagnostic read/assertion helpers. An end-to-end test must use the intended product entry and cannot bypass the behavior being validated via direct storage mutation or direct calls to internal implementation. Diagnostic controls used in historical flows may be adapted to the accepted Application boundary; preserve their required behavioral assertions. No test-only shortcuts may weaken production invariants.

Mandatory fault/concurrency coverage comes from S10.D1–D4, S10.C3 and the detailed specifications. Include at least the following cases (not an exhaustive replacement for those gates):

| Inject/observe | Assert |
|---|---|
| Named touch abort, explicit-position mv failure, attach transaction abort | no partial durable group; original placement or association remains; no orphan |
| Invalid initial vs later stale target/slot/association/doomed membership | exact domain vs conflict error, no retargeting or expanded destruction |
| Concurrent C/W commands and conflicting/unrelated admission events | serialized user work, pinned targets, reservation release and independent facts retained; no deadlock |
| Chrome create rejection | original Resource retained, no invented effect or fallback |
| Created Tab then binding failure/unknown commit | confirmed creation vs unknown binding; Stage 5 policy and exact pending correlation; no automatic close/retry/rebind |
| Close remove rejection, failed read or bounded verification timeout | no false proof of closure; actual absence + unbinding required |
| Goto activation succeeds, focus fails | confirmed activation, precise error/unknown remainder, no direct durable mutation |
| Nth doomed runtime closure fails | stop further planned closures, no final durable group, prior confirmed closures remain dormant |
| Runtime barrier succeeds then durable abort/uncertain commit | known abort preserves durable structure; unknown commit is unknown; no automatic retry |
| Lost response / Worker disconnect | distinguish transport unknown from Application Result; refresh authoritative state, no automatic non-idempotent replay |

Actual API facts require actual browser evidence. Fault injection validates product handling of a modeled failure; it does not prove Chrome produces that exact failure. Include time bounds and assertion failures for deadlock and event loss. Stage 12 recovery guarantees are not required or claimed.

## 8. Acceptance gates and traceability

`.agent/ACCEPTANCE.md` is the mandatory acceptance contract in its entirety, together with acceptance clauses of the agreed detailed specifications and the additional mandatory gates in section 0.6. Record the latter in the matrix and acceptance contract; retain all unaffected historical gates. The following is an execution index. It does not reduce any gate to a single example. Use namespaced IDs for new test/preflight identifiers to avoid confusing historical G0–G7 or H-G01–14.

| Official gate/group | Required evidence | Main batches |
|---|---|---|
| Stage 1–3 Core | `test:core`, deterministic/property, invariants and relevant integrations | all core changes; final |
| Stage 4/5/8 direct | `test:stages45`, Resource/Runtime/Observation/session invariants | B4/B5; final |
| Stage 6 G0–G6, Stage 7 L0–L5 | `acceptance:stage7` real MV3; parent provenance, lifecycle and durable state | B4/B5; final |
| Stage 6 G7 | `acceptance:human` or equivalent full historical headed flow | final |
| Stage 8–9 S8.1–3, S9.1–5 | `acceptance:stage89` actual MV3, IndexedDB v2, observations and restart | B4/B5; final |
| Stage 10A | exact explicit recovery strings, no fallback, automatic policy preserved | B4 |
| B01–B03 | lexical exactness, UTF-16, first lexical failure, round trip | B0 |
| B04–B05 | all command modes/options/roles, negative cases, empty vs missing | B0–B5 |
| B06–B08 | document-local session, safe reversible output, help purity | B0/B1/B6 |
| S10.C1 | typed Application facade/correlated DTOs/trusted boundaries | B0–B6 |
| S10.C2 | read models, config, resolution, read-only state | B1/B5 |
| S10.C3 | full Error registry, priorities, Result/effects and transport | B0–B6 |
| S10.D1 | exact mapping, compound atomicity, explicit attach | B2–B4 |
| S10.D2 | serialization, reservation/revalidation, event race and no deadlock | B3–B6 |
| S10.D3 | actual runtime, precise binding/provenance, failures, goto | B4/B6 |
| S10.D4 | destructive barriers, sequential fail-stop, atomic final group | B4/B5 |
| S10.E5 | generator, static MV3 ESM/CSP, full grammar, deterministic build | Phase 1A/B0/B6 |
| S10.E6 | H-G01–14 plus supplemental race/gesture/restart checks | Phase 1B/B4/B6 |
| S10.E9 | full direct, injected, real-browser, human, regression and recorded evidence | final |

All B01–B08 and Stage 10A executable gates remain required. The former partial Stage 10C documentation checkpoint is superseded by the integrated gates as documented; its applicable dual-error requirements remain. Old results describe historical runs, not current PASS. No new product behavior is needed simply to exercise reserved errors.

### 8.1 Host gate checklist (S10.E6)

The exact contract is `INTERACTION_HOST.md` and `.agent/ACCEPTANCE.md`. Use an individual matrix row for each H-G01–14 and its supplemental checks. Minimum index:

| Gate | Verify in actual MV3 runtime |
|---|---|
| H-G01 | C opens using actual user gesture |
| H-G02 | W creation, focus and resize |
| H-G03 | coexistence |
| H-G04 | full 19-command set in both C and W |
| H-G05 | independent cwd |
| H-G06 | W creation/closure creates no domain Node/Resource |
| H-G07 | Worker restart recognition |
| H-G08 | browser restart inventory classification |
| H-G09 | ordinary popup admission |
| H-G10 | `open` excludes W |
| H-G11 | cross-window `goto` |
| H-G12 | closing one host leaves the other unaffected |
| H-G13 | concurrent Host creation vs materialization exact correlation |
| H-G14 | no normal window: direct normal-window Resource creation |

Also test panel document recreation, rapid double launch, explicit New Window, navigation away from the dedicated host page, same-workspace-URL explicit materialization, incognito exclusion and error paths. For a full restart with lost provenance, verify the specified classification policy, not identity restoration by URL. If restoration is not observed under a given profile/setup, record the actual result and arrange a valid test of the relevant condition; do not mark unexercised behavior PASS.

### 8.2 Human interaction evidence

Browser API calls and DOM/CDP automation are appropriate for deterministic checks and the all-commands product path on both hosts. They do not replace system-level/real browser UI interaction for native toolbar, shortcuts, window management, gesture and focus requirements. Reuse or adapt the historical G7 headed flow and add C/W human-style flows. Automation should drive actual browser controls (using platform input where necessary) and assert observed effects. Screenshots support, but do not replace, state assertions. Use manual observation when automation cannot exercise a native control, and record the exact steps, actual result and evidence; never label an unperformed manual step PASS.

Representative C flow: open Launcher from toolbar, choose C, enter commands, switch ordinary tabs, observe document/session behavior, launch W from C, close/reopen C. W flow: open W, reuse/focus, explicit New Window, move/resize, enter commands, cross-window goto, close W and verify no domain pollution. Combined flow: in C create a unique named subtree, cd into it and create a child; in W verify shared tree and independent cwd, delete the subtree; in C verify cwd resets to Root before the next valid use. Verify actual identities and resource states. These flows supplement, not replace, full command-mode tests and historical human acceptance. No requirement to mechanically repeat every lexical case through system-level clicking.

### 8.3 Gate status and proof

For each gate/subcase record `NOT_RUN`, `PASS`, `FAIL`, or `BLOCKED`; use `NOT_RUN` with a stale-evidence note when rerun is needed. PASS requires the required assertions actually executed and met, with no skipped required condition. A mock, typecheck, historical log, successful command exit without assertions, or a prototype alone is not proof of a real-runtime gate. BLOCKED is not PASS. A genuinely superseded historical assertion requires the precise approved replacement contract and corresponding test; preserve the rest of the gate. No discretionary waiver or percentage-based acceptance.

Maintain a traceability matrix: gate/subcase → exact specification reference → implementation path/symbol → executable test and invocation → expected/actual assertion → status → evidence ID and tested revision. Include all legal command variants, negative cases, every registered Error mapping/details contract (reserved types need registry checks, not invented features), and all historical gates. Record coverage gaps as pending even when all existing tests pass. New script names are implementation choices; provide independently runnable focused scripts and a documented final aggregate or reproducible sequence.

## 9. Engineering records and evidence

Use the existing `.agent/` structure. Create the following stage-specific records during implementation; this guide is not itself evidence that they exist or have been executed.

| Path | Required contents |
|---|---|
| `.agent/STAGE10E_PROGRESS.md` | current checkpoint, task/batch status, dependencies, remaining work, next runnable task and blockers |
| `.agent/STAGE10E_GATE_MATRIX.md` | official gate/subcase traceability and current evidence, as in section 8 |
| `.agent/DESIGN_ISSUES.md` | unresolved design issues and explicit decisions when received; keep closed issue history |
| `.agent/evidence/` | small, durable, machine-readable acceptance/experiment reports with reproducible references |
| `.agent/ITERATIONS.md` | append chronological scope, changes, commands, results, failures, repairs, choices, and checkpoint references |
| `.agent/CHANGELOG.md` | actual implementation changes, not anticipated features |
| `.agent/ENVIRONMENT.md` | actual local verification prerequisites and versions, retain historical context |

Retain the existing ignored `.agent/runtime/` and `.agent/artifacts/` for ephemeral profiles, logs, test outputs and temporary products. Keep significant, sanitized proof available after a Git clone: do not make formal acceptance depend exclusively on ignored local logs. Evidence need not contain large raw traces; preserve the relevant measured facts, assertions and reproduction instructions. Do not commit credentials, private browsing data, extension signing keys, raw profiles, external Chrome API research documents or unnecessary generated archives. Generated parser/build files must follow the agreed reproducible packaging strategy; document which files are tracked or regenerated.

For each execution, record at least:

- Gate and subcase identifiers; run ID and timestamp; test script/version and exact invocation; expected and actual assertion results (including counts and seeds when relevant).
- Full tested Git revision and whether the tree was dirty, with enough source/test/dependency identification to reproduce the tested state; OS, browser/version, Node, generator and other relevant environment/fixture details.
- Status, relevant observed event/state facts, evidence paths, and diagnostics for failed/blocked cases. Distinguish real observations, simulation/fault injection, and historical evidence.
- Changes or deviations discovered, what was fixed, which gates require reruns, and the next action.

A small JSON report per prototype/batch/final run is recommended; format is an engineering choice. When attaching reports to a later commit, identify the actual tested implementation revision, not a report-only successor or a self-referential commit hash. If the tested code changes, invalidate affected evidence and rerun. Never fabricate a missing raw report from historical prose.

## 10. Failure, blocker and design-decision handling

Classify a failure before changing either product or test:

| Classification | Required action |
|---|---|
| Implementation defect | fix within existing contracts, add regression, rerun |
| Test/harness defect | repair harness, preserve behavioral assertion, rerun |
| Environment/dependency blocker | document exact missing capability and attempted remedies; use an authorized compatible alternative where possible |
| External API contradiction | reproduce minimally, record actual facts and affected accepted requirements; seek a compliant implementation |
| Specification gap/conflict | record concrete question; do not choose a new product behavior unilaterally |

An unresolved design issue must contain an ID, exact spec passages/references, reproducible actual behavior, expected behavior, why an implementation-only fix is insufficient, alternative approaches and their contract impacts, recommendation, affected gates/tasks, and the explicit decision needed. Do not edit agreed normative documents to close the issue without authorization. Pause only the affected behavior and continue independent work. Apply a later authorized amendment explicitly, link the decision, and update relevant tests/traceability.

For environment blockers, record actual command/error, platform and browser version, missing prerequisite, safe attempted fixes, next enabling action and blocked gates. Do not bypass security controls or mark a gate green because it cannot run. Do not convert an environmental failure into a product semantic change. If a required test needs manual input or user permission, specify the exact operation needed and continue other work when possible.

## 11. Git and resumability

Use the local `stage10e/implementation` branch (or resume the existing valid implementation branch). Preserve `main` and existing history as the design baseline. Make coherent local checkpoints for preflight/prototypes, validated vertical increments, fixes, and acceptance evidence. Use meaningful commit subjects (e.g. `test: ...`, `feat: ...`, `fix: ...`, `docs: ...`). Do not represent a provisional experiment or blocked increment as an accepted stage. An incomplete checkpoint may be saved when needed for handoff; clearly label pending gates and work.

Before committing, inspect `git status` and `git diff --check`, scope the files, check for accidental policy/secret/profile artifacts, and record which tests actually ran. Do not discard pre-existing user edits, amend historical commits, force-push, push to an external remote, merge into `main`, or make a formal Stage 10 archive without authorization. No per-batch ZIP is required. Keep code, tests, build configuration, lockfile and sufficient documentation/evidence together so another agent can resume from Git without this conversation.

When resuming, read the progress, gate matrix, open issues, recent iteration log and actual Git diff first. Verify current environment and evidence validity, then take the next ready task. Avoid rebuilding the plan from scratch or repeating passed experiments without a reason; final acceptance still requires current evidence.

## 12. Phase 5 — Definition of done and final handoff

Declare `READY_FOR_REVIEW` only when all of the following hold, including AUDIT-05 and ID-G01–ID-G10 on the final migrated implementation:

- All accepted Stage 10 contracts, 19 commands and every specified invocation mode are implemented and reachable through both actual hosts. E08 gaps and discovered correctness defects are resolved; no placeholder/no-op implementation substitutes for required behavior.
- Full specification-to-code-to-test audit completed against every applicable gate in `.agent/ACCEPTANCE.md` and the detailed specs. All mandatory Stage 10A/B/C/D/E, H-G01–14/supplemental checks, and still-applicable Stage 1–9 gates PASS. No skipped mandatory test, unresolved correctness issue or unknown acceptance status.
- Actual MV3 runtime and headed human-style flows on both hosts completed; actual worker/browser restart and failure/concurrency evidence recorded. Mock evidence does not replace required real-runtime evidence.
- Typecheck, clean dependency installation (or documented prepared offline dependencies), deterministic parser generation, build and packaged extension loading reproduced from the implementation checkpoint. Run final regression and new acceptance on that same implementation. If code or harness changes, rerun affected gates before declaring completion.
- Worktree and commits reviewed; current progress, gate matrix, environment, evidence, iterations, changelog and implementation validation records accurately describe reality. Provide runnable commands and test prerequisites. Preserve agreed semantics and disclose all decisions, deviations, remaining non-blocking limitations and unexecuted checks; any unexecuted mandatory check precludes READY_FOR_REVIEW.

The agent should continue autonomously from task to task until it reaches one of these truthful handoff states:

| State | Meaning |
|---|---|
| `READY_FOR_REVIEW` | all mandatory gates passed on the final implementation; ready for user review, not formally archived |
| `DESIGN_BLOCKED` | remaining work requires an explicit design decision; independent tasks exhausted |
| `ENVIRONMENT_BLOCKED` | required capability/permission unavailable; independent tasks exhausted |
| `IN_PROGRESS` | execution interrupted/budget exhausted, or further implementable work remains; save checkpoint and resume instructions |

If several blockers coexist, record them all. Do not stop after writing a plan or completing the first prototype, and do not claim completion from historical PASS or a green subset. An interrupted run is not failure of the project; record the actual incomplete state rather than inventing evidence.

### Final report to the user

Return a concise implementation handoff with:

1. Overall status, actual branch/full HEAD and worktree status; completed and outstanding scope.
2. Main implementation changes, known specification gaps fixed, and any mechanical choices made within the approved contracts (including generator/tool versions and local test approach).
3. Gate summary with exact commands, actual results and links/paths to the complete matrix and evidence. Explicitly identify real Chromium and human-style runs versus simulated failures.
4. All blockers, failures, unrun checks, deviations and design questions, including any remaining risks or test limitations. State whether each prevents acceptance.
5. Reproduction instructions from a clean checkout and, for unfinished work, the precise next runnable task and prerequisites.

Do not claim the stage has been formally archived. The user will review the candidate and separately decide formal archival. No external push, ZIP export, or merge is implicit in completing this guide.

## 13. Start instruction

Begin with section 0, then section 1 and Phase 0. Resume the existing progress and gate matrix from the actual workspace. Execute R0–R4, preserving completed E01–E09 functionality and all applicable gates. Record the authorized NodeId amendment, repair AUDIT-05, implement the safe encoding migration, and rerun the full acceptance audit. Continue independent tasks where blocked. Follow every agreed document throughout; section 0 is the sole new authorization for this continuation, not permission to alter other specifications.
