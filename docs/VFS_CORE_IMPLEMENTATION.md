# Browser VFS — Core Implementation & Validation

本文档记录 Stage 1–3（Node / Tree / Addressing）当前实现映射与验证状态。它不是新的领域规范；领域语义仍以 `NODE_SPEC.md`、`TREE_SPEC.md`、`ADDRESSING_SPEC.md` 为准。

## 1. 实现边界

VFS Core 不依赖 Chrome runtime：

```text
Node identity
  +
Tree topology
  +
NameBinding / Address Resolver
```

Chrome Admission、Resource、Runtime、Lifecycle 只作为 Core 的调用方。

当前实现：

```text
src/domain/ulid.ts
  standard ULID generation, reversible random-first NodeId codec and prefix normalization

src/vfs/tree-core.ts
  Root/parent/orderKey
  <V1>-<V6> implementation helpers
  invariant validation

src/addressing/name-bindings.ts
  NameBinding validation / NFC normalization
  get/set/remove name

src/addressing/resolver.ts
  absolute / relative address
  . / ..
  global @ID anchor
  constrained @ID component
  short-ID expansion
  unnamed-transparent traversal
  named barrier
  candidate-set evaluation
  resolveMany / resolveOne

src/vfs/core-service.ts
  chrome.storage-backed durable facade for non-destructive Stage 1–3 operations
```

Stage 6 admission and Stage 7 lifecycle now reuse `tree-core.ts` instead of maintaining separate topology mutation implementations.

## 2. Root and identity

Root remains a virtual `ParentRef` and is never inserted into the Node map.

Explicit and admitted nodes use `createNodeId()`. The Core validates the 16 random and 10 timestamp characters and rejects duplicate live IDs. Resource creation and request correlation use `createUlid()`.

The domain rule that a deleted NodeId is never reused is maintained operationally by allocating fresh NodeIds rather than accepting a user-selected ID in the durable service. A historical/tombstone-level proof against reuse across all deleted history is a persistence concern and is not introduced before Stage 9/12.

## 3. Topology validation

Every committed Core state validates:

```text
Node map key == Node.id
parent exists or Root
node != own parent
all parent chains reach Root
no cycles
finite orderKey
NameBinding points to an existing Node
NameBinding is syntactically valid and NFC-normalized
```

Sibling queries always sort by:

```text
(orderKey, NodeId)
```

`orderKey` collisions are legal.

## 4. Mutation semantics

Implementation helper function names in this section are non-normative; canonical Core identities remain `<V*>`.

### `<V5>`

`moveNode(nodeId, targetParent)` preserves NodeId and NameBinding and rejects self/descendant parents.

The implementation places the affected Node last under its target parent. This now matches the frozen `<V5>` Core semantic: target-parent placement is append-last, including same-parent execution.

### `<V2>`

`removeLeafNode()` rejects non-leaf targets with `ENOTEMPTY` and removes the target NameBinding together with the Node.

### `<V3>`

`removeSubtree()` deletes exactly the target subtree and every NameBinding owned by deleted Nodes.

### `<V4>`

`spliceNode()` deletes only the target Node, removes only its binding, promotes direct children to the target parent, preserves their relative order, and places the promoted block at the target's former sibling position.

Resource/runtime-aware deletion still goes through `LifecycleService`, which satisfies Stage 7 barriers before invoking these Core mutations.

## 5. Addressing semantics

The resolver implements the Stage 3 candidate-set model:

```text
absolute expression -> {Root}
relative expression -> {cwd}
leading @ID          -> global Node anchor
```

Name and constrained `@ID` traversal can cross unnamed Nodes. Any non-target named Node stops that branch at the current address level.

Short `@ID` is expanded globally before traversal:

```text
0 matches  -> ENOENT
1 match    -> full canonical NodeId
>1 matches -> EAMBIGUOUS
```

Intermediate name ambiguity remains a candidate set. `resolveOne()` applies final cardinality and reports `ENOENT` / `EAMBIGUOUS`; `resolveMany()` returns the candidate set.

## 6. Validation gates

Run:

```bash
npm run test:core
```

The suite covers deterministic Stage 1–3 examples plus a randomized mutation sequence. Current coverage includes:

- standard ULID and random-first NodeId generation,
- Root and `(orderKey, id)` ordering;
- dangling/self parent and cycle rejection;
- `<V5>` identity/binding preservation;
- `<V2>/<V3>/<V4>` semantics;
- NameBinding syntax, NFC normalization, duplicate names;
- unnamed-transparent traversal and named barriers;
- intermediate vs final ambiguity;
- global vs constrained `@ID`;
- short-ID expansion;
- `.`, `..`, cwd and trailing slash;
- hundreds of random topology mutations with invariant checking after every step.

Integration regression gates:

```bash
npm run acceptance
npm run acceptance:stage7
npm run acceptance:human
```

These ensure the same Core implementation continues to satisfy the already validated Chrome Admission and Lifecycle paths.

## 7. Explicitly not frozen here

This implementation does not freeze:

- `orderKey` allocation / insertion / rebalancing strategy;
- changes to the archived Stage 9 physical durable schema (see `PERSISTENCE_MODEL.md`);
- CLI vocabulary;
- crash recovery / journaling / compensation.
