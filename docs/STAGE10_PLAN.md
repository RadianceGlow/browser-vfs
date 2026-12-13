# Browser VFS — Stage 10 integrated decision baseline and readiness review

> **2026-12-13 · READY_FOR_REVIEW** · [Revision 2](../IMPLEMENTATION_GUIDE.md) passed on `e46515682541507229a79d4ac63f908a2548ccc9`. See [progress](../.agent/STAGE10E_PROGRESS.md), [the gate matrix](../.agent/STAGE10E_GATE_MATRIX.md) and [verification](../.agent/evidence/stage10e.json).

On 2026-12-12 the user confirmed both terminal hosts, an independent parser retaining VFS grammar and the application and workflow designs. Stage 10E implements 19 commands in the side panel and the workspace. The independent review and follow-up verification are recorded below.

## 1. Decisions and status

| stage | accepted baseline | status / authority |
|---|---|---|
| 10A | 19 command tokens; explicit arbitrary recovery string | frozen CLI_COMMANDS, CLI_VOCABULARY, RESOURCE_SPEC §7.4 |
| 10B | B01–B08 grammar, safe output, session, standalone help | frozen CLI_GRAMMAR / CLI_SESSION |
| C01 | B — shared Application facade, query/command split; trusted explicit vs automatic entry | APPLICATION_API |
| C02 | independent semantic discriminants, dual TargetRef, typed creation/position unions, correlated response mapping | APPLICATION_API |
| C03 | B — purpose-specific Read Model; separate association/runtime observations; durable snapshot + best-current | APPLICATION_API |
| C04 | B — static typed registry, admission.parent and display.idLength | APPLICATION_API |
| C05 | C — query Result, command Result+EffectReport on both branches; applied/noop; partial failure/unknown | RESULT_ERROR_SPEC |
| C06 | B — dual POSIX-style + semantic type, static registry, typed details, deterministic validation, phased allocation; separate raw C0 lexical error | ERROR_REGISTRY |
| D01 | B — in-memory Typed ActionPlan, planner/executor separation | WORKFLOW_EXECUTION |
| D02 | B — compound whole-state durable atomic group | WORKFLOW_EXECUTION |
| D03 | A — exact URL pass-through; live completion after binding; close confirmation + recheck; goto activation then focus | WORKFLOW_EXECUTION |
| D04 | B — runtime barrier then one final durable group with logical resource/reference/tree barriers | WORKFLOW_EXECUTION |
| D05 | D — user queue + event coordination + precondition revalidation; canonical targets pinned; conflict returns, no automatic whole-plan retry | WORKFLOW_EXECUTION |
| D06 | A — fail-stop, sequential teardown, confirmed/unknown effects, transport unknown independent | WORKFLOW_EXECUTION |
| D07 | B — separate explicit mapping all commands and modes | WORKFLOW_MAPPING |
| E01–E04 | B — layered application/workflow/protocol, typed dispatcher, read adapters, internal throw + public Result | APPLICATION_API / WORKFLOW_EXECUTION / RESULT_ERROR_SPEC |
| E05 | C1 — independent build-time generator, generic VFS grammar + command registry; Peggy 5.1.1 with a static MV3 parser | LANGUAGE_ARCHITECTURE |
| E06 | C + W selectable, H01–H09 defaults | INTERACTION_HOST |
| E07 | B — implement by dependency batches | below |
| E08 | B — fix existing gaps with corresponding batches and regression gates | below |
| E09 | C — unit/contract/property, workflow/fault injection, real Chromium, human flow | .agent/ACCEPTANCE.md |

The implementation includes the C01–C06 contracts, D01–D07 workflow rules and E01–E09 checks. Stage 10 remains open for user review.

## 2. Implementation sequence and exit criteria

| batch | work | exit evidence |
|---|---|---|
| E01–04 | shared protocol, Application facade, typed request/response, query/config adapters, action plan, concurrency / runtime boundary | all public DTOs validate, centralized registry, no direct Core bypass, deterministic mock failures |
| E05 | select and lock generator; executable grammar, token spans, safe quoting, option registry, intent builder/help | grammar prototype gate; exact B01–B08 tests; all 19 command grammar/modes, no execution on invalid/help |
| E06 | C+W launcher/hosts, host provenance and normal-window selection | H-G01–14 real Chromium plus race/restart/gesture tests |
| E07.1 | pwd cd resolve ls tree stat | session, candidate set, aggregate read status |
| E07.2 | touch name unname | identity/name, atomic creation |
| E07.3 | mv reorder | exact gap, composite atomicity, conflict |
| E07.4 | attach detach open close goto | explicit string, runtime/host policy, failure effects |
| E07.5 | rm splice config | all-runtime barrier, atomic durable reference repair, session validity |
| E08 | fix earlier implementation gaps alongside related feature | old + new tests, failure injection |
| E09 | final aggregate validation and human flow on both C/W | all required gates PASS, no outstanding correctness blocker |

## 3. Implementation changes since the design checkpoint

The review of `a077ce3` identified these gaps. Each row links the earlier observation to its implementation and regression coverage in the [gate matrix](../.agent/STAGE10E_GATE_MATRIX.md).

| Earlier observation | Implemented behavior | Coverage |
|---|---|---|
| Recovery input passed through a URL parser | Explicit strings are stored verbatim. Automatic observation retains its own policy. | 10A, S8, S9.5 |
| Individual mutations exposed intermediate durable states | Workflow plans group named creation, movement and the final teardown changes in a single durable transaction per command. | D1, D4 |
| Teardown relied on binding state | Sequential closure verifies actual absence and unbinding before the final commit. The commit repairs references together with the tree. | D2–D4 |
| Runtime creation and host Tabs needed disambiguation | Creation chooses an eligible normal window. Exact Tab identity separates workspaces from resources and external candidates. | D3, H-G07–14 |
| The diagnostic bridge and command handlers were separate | Typed requests, correlation, validation, effects and shared error identities cover both hosts. | C1–C3 |
| No CLI or generator integration | The build generates a static Peggy parser. Both terminals share the command table, lexer, application and workflow code. | B01–B08, E5–E6 |

The historical correction to the quoted newline example in CLI_GRAMMAR §2.4 left the grammar unchanged.

## 4. Independent review of Stage 10E

The original three injected probes failed on `d89c1a3`. The same probes passed after the fixes. The fourth finding concerned the implementation structure. The committed tests extend those probes and cover all four findings.

| Finding | Resolution | Gates |
|---|---|---|
| AUDIT-01 | A late create success or rejection releases its own pending exclusion. The admission coordinator rechecks deferred candidates. | S10.D2, S10.D3 |
| AUDIT-02 | The complete runtime observation in `stat` has a 1500 ms budget. Timeout yields `unavailable` subject to durable ownership revalidation. | S10.C2, S10.D2 |
| AUDIT-03 | Clients preserve correlated failures before cwd validation and distinguish invalid or missing responses. | S10.C1, S10.C3 |
| AUDIT-04 | [The typed registry](../src/config/registry.ts) drives configuration parsing, DTOs, effects, reads and prepared writes. | S10.C1, S10.C2, S10.D2 |
| AUDIT-05 | Verified open returns independently of title, icon and navigation replay. Ordered observers recheck ownership and report failures. | S10.D2, S10.D3 |

### Revision 2 identity amendment

The [NodeId encoding](NODE_SPEC.md) puts 16 random characters before the ten timestamp characters. Only NodeId and references to nodes change. [Migration and backup](PERSISTENCE_MODEL.md#93-nodeid-升级与回退) cover the one-time v3 conversion and invalidation of old locators. [ID-G01–10](../.agent/STAGE10E_GATE_MATRIX.md#v2-补充验收) record the implementation and test results.

### Stage 5 binding policy

[RUNTIME_BINDING §13.2](RUNTIME_BINDING.md) and [D03](WORKFLOW_EXECUTION.md) govern failed creation and binding. A late response to a timed-out request cannot revise its unknown outcome. After a confirmed failure before binding, any residual Tab enters ordinary admission independently. The original Resource remains dormant. An uncertain bind retains exact correlation. No automatic close, retry or rebind is authorized. An unsettled browser promise can still defer classification until it settles in the same worker.

## 5. Deferred unchanged

Stage 3 Unicode scalar/length constraints; Node Timeline / Orphan Resource; full scripting/pipeline/expansion; additional CLI vocabulary and flags beyond the approved `--full` display switch; Tree UI + push invalidation (11); durable operation journal, crash recovery, automatic compensation/retry, broader reconciliation and exactly-once (12). No automatic rebind by URL. The only schema change is the [NodeId migration](PERSISTENCE_MODEL.md#93-nodeid-升级与回退). Transient session coordination for internal hosts may evolve compatibly with old session data.

## 6. Historical design checks and current evidence

The design review at `a077ce3` checked 19 command mappings, 17 coarse codes and 50 semantic mappings with 49 preserved from the previous registry. It also checked the Core placeholder set, relative links, whitespace, typecheck, build, 18 Core tests and 16 Stage 4/5/8/9 tests. That review preceded the Stage 10 executable gates.

The [current verification record](IMPLEMENTATION_VALIDATION.md#stage-10e-verification) covers the clean offline build, direct tests, fault injection, Chromium and native input. The [iteration log](../.agent/ITERATIONS.md) retains the original audit reproduction and subsequent checkpoints.
