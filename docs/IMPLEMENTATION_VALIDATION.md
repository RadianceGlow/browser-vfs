# Browser VFS implementation validation

> **2026-12-13** · [Stage 10E verification](#stage-10e-verification) includes the current Stage 1–9 regression. The earlier sections record the original archive and design checkpoints.

## Stage 1–9 implementation validation

Status date: 2026-09-14

This document records implementation coverage and validation evidence for the archived Stage 1–9 architecture. It does not redefine domain semantics; normative decisions live in the stage specification documents.

A stage is marked **PASS** when its current archived semantics have direct tests and Chrome-dependent behavior has passed a real Chromium gate.

## Summary

| Stage | Scope | Implementation status | Validation |
|---|---|---|---|
| 1 | Node Identity | implemented | PASS |
| 2 | Tree Topology | implemented for frozen semantics | PASS |
| 3 | Addressing | implemented | PASS |
| 4 | Resource Domain | implemented, including `<R3>` | PASS |
| 5 | Runtime Model | implemented for current model | PASS |
| 6 | Admission & Coordination | implemented for archived normal paths | PASS |
| 7 | Cross-Lifecycle Policy | implemented for archived normal paths | PASS |
| 8 | Observation / Recovery Promotion / Presentation | implemented | PASS |
| 9 | Persistence Model | implemented on IndexedDB v2 + storage.session | PASS |

Open Stage 2/5 policy details that were deliberately left provisional remain documented in their respective specifications; PASS does not silently freeze those unrelated open decisions.

## Stage 1 — Node Identity

Validated by `npm run test:core`:

- generated IDs are canonical 26-character ULIDs;
- Node identity survives `<V5>/<V6>` operations;
- Root is not represented as a Node.

Result: **PASS**.

## Stage 2 — Tree Topology

Validated by deterministic tests and a randomized mutation sequence:

- parent existence and Root reachability;
- no self-parent and no cycles;
- sibling total order `(orderKey, id)`;
- `<V5>` append-last, `<V6>` exact sibling-slot insertion, `<V2>`, `<V3>`, and `<V4>`;
- `<V4>` preserves surviving child identity and relative placement semantics;
- NameBinding cleanup is consistent with destructive mutations.

The implementation helper `moveNode()` places the affected node append-last. The helper name is non-normative; `<V5>` is the canonical identifier, and append-last is now the frozen Core placement semantic.

Result: **PASS for frozen Stage 2 semantics**.

## Stage 3 — Addressing

Validated by `npm run test:core`:

- NameBinding NFC normalization and syntax rules;
- duplicate names;
- unnamed-transparent traversal and named barriers;
- absolute/relative addressing;
- `.`, `..`, Root `..`, cwd, trailing slash;
- global `@FULL_ID` and short-ID expansion;
- constrained `@ID` traversal semantics;
- candidate-set ambiguity and final `ENOENT` / `EAMBIGUOUS` behavior.

Result: **PASS**.

## Stage 4 — Resource Domain

Direct validation in `tests/stages/` covers:

- Resource owner existence;
- one Resource maximum per Node;
- mandatory ResourceRecoveryState lifetime association;
- orphan Resource / dangling RecoveryState rejection;
- initial recovery URL policy `pendingUrl -> url -> about:blank`;
- `<R1>` Node + Resource + RecoveryState creation semantics;
- dormant `<R2>` preserving Node;
- `<R3>` navigation-driven `restoreUrl` replacement preserving Resource identity;
- stale observation rejection.

The former Stage 4 `<R3>` implementation gap was closed by Stage 8 Observation/Recovery wiring.

Result: **PASS**.

## Stage 5 — Runtime Model

Direct tests validate:

- `ResourceId -> 0..1 RuntimeBinding`;
- `chromeTabId -> 0..1 RuntimeBinding`;
- unbind and `tabs.onReplaced` in-place replacement behavior;
- PendingMaterialization before `tabs.create()`;
- exact returned `chromeTabId` correlation;
- successful materialization without Resource identity change;
- `tabs.create()` failure cleanup;
- binding commit failure leaves Resource dormant and does not heuristic-rebind.

Real Chromium acceptance additionally validates session binding persistence and actual close/unbind paths.

Result: **PASS for the current Stage 5 model**.

## Stage 6 — Admission & Coordination

`npm run acceptance:stage7` reruns Stage 6 G0–G6 in real Chromium 144:

- build/load and startup admission;
- ordinary external new-tab admission;
- `webNavigation.onCreatedNavigationTarget` explicit-parent provenance;
- durable `selectedAdmissionParent`;
- close -> unbind without Tree deletion;
- exact materialization correlation without duplicate identity;
- full browser restart preserving durable Tree and selection.

Stage 9 additionally persists pending candidate/claim/commit/navigation coordination in `chrome.storage.session` so a service-worker restart does not depend on worker globals.

Current result: **7/7 PASS**.

## Stage 7 — Cross-Lifecycle Policy

Real Chromium L0–L5 validate:

- actual close -> RuntimeBinding removal while durable Node/Resource survive;
- live Resource termination closes Tab before `<R2>`;
- live `<U10>` follows runtime -> resource -> Tree ordering;
- `<U12>` terminates target lifecycle only and preserves promoted children;
- mixed live/dormant `<U11>` closes all doomed live Tabs before subtree removal;
- `selectedAdmissionParent` pointing into the doomed set is repaired to Root before Tree mutation;
- no normal destructive workflow intentionally leaves an unmanaged Tab.

Stage 6 + 7 combined result: **13/13 PASS**.

Crash journaling, retry, compensation and cross-system partial-failure recovery remain Stage 12 work.

## Stage 8 — Observation / Recovery Promotion / Presentation

Direct and real Chromium validation covers:

- top-level committed/history/fragment observations produce recovery candidates;
- error observations do not promote or clear previous recovery state;
- stale observations cannot overwrite newer `restoreUrl`;
- pre-binding observations are buffered in `chrome.storage.session` and replayed after exact binding;
- normal promotion accepts `http:`, `https:`, `chrome:`, and `file:`;
- `about:blank` is creation fallback only;
- `chrome://settings/` admission/materialization works in Chromium 144;
- browser/user-originated `file://` is durable-admissible;
- extension `file://` materialization can fail without local-file capability without corrupting durable state;
- Presentation is latest `title + iconUrl` snapshot from `tabs.get()`;
- dormant Resources retain Presentation;
- Resource termination removes Presentation ownership;
- incognito Tabs are excluded from ordinary durable admission;
- no screenshot/Blob preview path or `activeTab` preview permission exists.

Result: **PASS**.

## Stage 9 — Persistence Model

Real Chromium `npm run acceptance:stage89` validates:

- IndexedDB `browser-vfs` physical schema version 2;
- stores `nodes`, `nameBindings`, `resources`, `presentation`, `settings`;
- `nodes.parentId` index;
- unique `resources.nodeId` index;
- obsolete screenshot `previewCache` absent;
- merged Resource + mandatory recovery physical record;
- latest `restoreUrl`, title and icon survive browser restart;
- `chrome://` dormant -> materialize;
- `file://` capability failure preserves legal durable state;
- force-terminating the MV3 service worker and waking it again preserves a valid current-session RuntimeBinding;
- legacy whole-state migration reaches formal IndexedDB storage and removes the legacy source after success;
- v1 -> v2 migration removes obsolete screenshot storage and converts presentation favicon field naming;
- durable/session startup pruning removes session Resource references that no longer exist durably.

Targeted high-frequency IndexedDB paths are used for `<R3>` and Presentation updates; complex Tree mutations may continue to use the whole-state facade while preserving one durable transaction boundary.

Result: **8/8 real Chromium Stage 8–9 gates PASS**.

## Headed Human Flow

`npm run acceptance:human` validates the normal interaction sequence:

- page-derived child -> source Node;
- ordinary `Ctrl+T` -> selected admission parent rules;
- popup changes durable admission parent;
- `Ctrl+W` -> dormant while durable Tree survives;
- `Alt+F4` restart -> durable Tree/selection survives.

Current result: **PASS** when executed independently.

## Commands

Focused commands:

```bash
npm run typecheck
npm run test:core
npm run test:stages45
npm run acceptance:stage7
npm run acceptance:stage89
npm run acceptance:human
```

Convenience aggregate:

```bash
npm run validate:current
```

Current component results:

```text
Core                 18/18 PASS
Stage 4/5/8 direct   16/16 PASS
Stage 6/7 Chromium   13/13 PASS
Stage 8/9 Chromium    8/8 PASS
Headed human          PASS
```

In the current execution harness the outer aggregate command may hit the tool execution window while entering the final headed test; each component is therefore also run independently and must pass before an archive milestone is accepted.

## Stage 10 design history

- **10A** froze 19 command tokens and permitted any explicit recovery string including empty and unparseable input. The existing URL parse invariant needed revision. Automatic admission and promotion retained their own policies.
- **10B** recorded B01–B08 on 2026-12-08 in [CLI_GRAMMAR](CLI_GRAMMAR.md) and [CLI_SESSION](CLI_SESSION.md).
- **10C / 10D** adopted dual error identity, the shared typed facade, read models and workflow plans. Review identified separate commits for reference repair and tree teardown as a Stage 9 gap.
- **10E design review** selected a build-time parser generator and C/W hosts. The early check passed typecheck, build, 18 Core tests and 16 Stage 4/5/8/9 tests. [Stage 10 plan §6](STAGE10_PLAN.md) preserves the historical mapping checks.

## Stage 10E verification

**READY_FOR_REVIEW** on 2026-12-13. The [stage record](../.agent/STAGE10E_PROGRESS.md) identifies the branch, the original main checkpoint and the exact candidate. The [gate matrix](../.agent/STAGE10E_GATE_MATRIX.md) links the executable assertions and the [recorded run](../.agent/evidence/stage10e.json) for `e46515682541507229a79d4ac63f908a2548ccc9`. Follow the [Windows environment instructions](../.agent/ENVIRONMENT.md) and run `npm.cmd run verify:stage10` from a clean working tree with a primed local cache.

The aggregate installed the locked dependencies offline. Repeated builds produced the same output digest and the static Peggy parser loaded inside MV3. All 147 direct tests passed, including the 50 error mappings and 2500 UTF-16 round trips with seed 413. The separate parser probe repeated four tests. The original Stage 4/5/8/9 direct entry point contains 16 tests in this checkout. Earlier counts remain historical.

Chrome for Testing 158.0.8127.18 passed 13 Stage 6/7 groups, eight Stage 8/9 groups, 25 Stage 10 groups and the cold inventory check. A disposable profile had file access disabled for the real S9.5 rejection. Both terminal documents ran all 19 commands. Prefix display, `--full`, cross-host configuration, complete persisted identities and the configuration after browser restart were verified. The captures show a full creation result and abbreviated IDs without ellipses. Workflow tests use injected failures, including controlled transaction aborts in the actual IndexedDB implementation. Two headed scripts exercised 6 + 6 groups using Windows input directed at test windows on a private desktop. The [side panel](../.agent/evidence/side-panel.png) and [workspace](../.agent/evidence/workspace.png) captures show the same subtree and independent prompts.

The first [independent audit regressions](../.agent/STAGE10E_GATE_MATRIX.md#独立审计回归) added 12 direct tests and three browser groups. The tests delay real Chrome API replies and inject a snapshot failure in a disposable worker. They cover independent admission after a timeout, bounded runtime observations, preserved command and query failures in both hosts and a typed configuration registry. A never-settling create call can still defer classification while its Tab identity is unknown.

Revision 2 closed AUDIT-05. The unchanged probe held the presentation response after binding and both the open and a queued command finished. Seven additional tests covered timeouts, diagnostic reporting, replay after candidate cleanup, equal-time navigation during verification and stale ownership after unbinding, replacement or pruning. In Chrome the harness held a real presentation read during a side-panel open and a workspace write. All three original independent probes also passed separately, for 150 distinct direct tests including the 147 above.

The [supplemental matrix](../.agent/STAGE10E_GATE_MATRIX.md#v2-补充验收) covers all ten identity gates. The 11 migration groups used synthetic records and actual IndexedDB in an isolated Chrome profile. They exercised fresh data, v1 and v2 upgrades, legacy local import, injected aborts, a blocked connection, corrupt data rejection, overlapping keys, migration after an interrupted transaction, both hosts and further restarts. A 0.0.2 fixture and the actual 0.0.3 build ran at the same extension path across browser processes. A separate worker restart retained the live binding and settled its pending operation. The startup path now uses a distinct service worker entry to avoid the old cached module. Testing did not migrate any normal user profile. Follow the [backup and address conversion procedure](PERSISTENCE_MODEL.md#93-nodeid-升级与回退) before using existing data.

The implementation accepts explicit recovery strings verbatim, commits compound changes atomically and confirms actual runtime closure before a destructive commit. Launch and admission coordination distinguishes host windows from ordinary tabs, including concurrent creation at the same URL. When session provenance is gone, H05 applies to the restored inventory. Chrome omitted API-created extension popups in the restart experiment, so the cold test uses an actual restored popup with the exact URL and two controls. This result makes no guarantee that Chrome will reopen a given window.

Review and archive remain separate. No Stage 11 tree interface or Stage 12 crash recovery is included.
