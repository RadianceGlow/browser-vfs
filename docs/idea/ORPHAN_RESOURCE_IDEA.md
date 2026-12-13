# Idea: Allowing Orphan NetworkResources

> Status: **Not adopted for the current architecture.**
>
> Current decision: Browser VFS **does not allow orphan `NetworkResource` as a valid domain state**. Resource creation and Node association are one canonical domain transition. Any persisted Resource that is not referenced by a Node is treated as **dangling data** and is subject to reconciliation/cleanup.

## 1. Definition

An **orphan Resource** is a valid `NetworkResource` that exists without any current Node association:

```text
Resource R1
└── no owning Node
```

This must be distinguished from a **dangling Resource**:

```text
Dangling Resource
= persistence inconsistency / partial-failure residue
= not a valid domain object
```

The current architecture permits the latter to exist temporarily as corrupted or stale persisted state, but does not expose it as an operable Resource.

## 2. Why allowing orphan Resources could be useful

### 2.1 Independent Resource lifetime

Allowing orphan Resources decouples:

```text
Resource lifetime
from
Node association lifetime
```

A Resource could survive detachment from one Node and later be attached to another Node without changing `resourceId`.

Possible workflow:

```text
Node A → Resource R1
        ↓ detach
        R1
        ↓ attach
Node B → Resource R1
```

This makes Resource identity more independent and more reusable.

### 2.2 Resource pool / library

A future Browser VFS could introduce an independent Resource library:

```text
Resource Library
├── R1
├── R2
└── R3
```

Nodes would then reference Resources rather than own their entire lifecycle.

Potential uses include:

- saved browsing resources not currently placed in the VFS tree;
- a staging area before assigning a Resource to a Node;
- a resource picker for reusing previously created Resources;
- bookmark/session import before tree placement is finalized.

### 2.3 Resource reassignment

If a Resource can temporarily exist without an owner, moving the same Resource identity between Nodes becomes straightforward:

```text
A → R1
↓
R1
↓
B → R1
```

Without valid orphan state, the same operation must instead be expressed as an atomic reassociation transition or as destruction + creation of a new Resource identity.

### 2.4 Import and staging workflows

Bulk import, backup restore, session import, or external synchronization may naturally discover Resources before their final VFS placement is known.

An orphan-capable architecture could stage these directly as normal domain Resources rather than introducing a separate import/staging model.

### 2.5 Future shared Resources

If the architecture ever evolves from:

```text
Resource → exactly 1 Node
```

to:

```text
Resource → 0..N Nodes
```

then allowing zero-owner Resources becomes structurally natural.

Potential scenarios:

- multiple Nodes representing different VFS views of the same logical browsing Resource;
- aliases/bookmarks that refer to one Resource identity;
- shared recovery state across different tree placements.

### 2.6 Undo / trash support

An orphan Resource could preserve Resource identity temporarily after a Node is deleted, making later restoration possible without reconstructing the Resource.

However, the same goal can also be achieved by preserving a tombstoned Node and keeping the association intact, which may produce clearer lifecycle semantics.

## 3. Architectural costs

### 3.1 Ownership becomes ambiguous

Once orphan Resources are legal, the system must define:

- who owns a Resource;
- whether ownership is required for mutation;
- whether an orphan Resource can be opened;
- whether it can receive Recovery State updates;
- how it is addressed from CLI/UI when it has no Node path.

### 3.2 Garbage collection becomes necessary

The system must distinguish intentionally retained orphan Resources from abandoned ones.

Possible policies would be required:

- indefinite retention;
- TTL-based cleanup;
- explicit user deletion;
- reference counting;
- trash/archive states.

This adds a Resource lifecycle independent of Node lifecycle.

### 3.3 Addressability becomes a separate problem

Current human addressing resolves to `Root | NodeId`.

An orphan Resource has no Node and therefore no place in the Addressing Layer unless the system adds a second address namespace such as:

```text
resource:@RESOURCE_ID
```

or an independent Resource browser/library.

This would widen the CLI and UI model substantially.

### 3.4 Runtime semantics become more complex

If an orphan Resource may still have a RuntimeBinding, the system must support:

```text
Resource R1
└── Chrome Tab T173

but no Node
```

Then questions arise:

- where does the Tab appear in the Tree UI;
- how does `pwd`, `tree`, or Node-based navigation refer to it;
- whether every live Chrome Tab still has a Node;
- whether adopting an external Tab first creates a Resource or first creates a Node.

### 3.5 Deletion semantics become harder

With strict ownership, Node deletion naturally cascades:

```text
Node deleted
→ Resource deleted
→ Recovery/Projection cleanup
```

With orphan Resources, deletion must decide whether to:

- keep the Resource;
- delete it;
- move it into a Resource pool;
- tombstone it;
- close or retain a live runtime.

### 3.6 Sharing introduces further invariants

If orphan support later leads to shared Resources, additional rules become necessary:

- `Resource → N Nodes` cardinality;
- whether Recovery State is shared or Node-specific;
- whether RuntimeBinding belongs to Resource or Node;
- whether one Resource may have multiple live Tabs;
- how deletion behaves when one of several associations is removed.

These would materially alter the current model.

## 4. Current architecture decision

For the current Browser VFS architecture:

```text
Node      → 0..1 Resource
Resource  → exactly 1 Node
```

A `NetworkResource` is valid only while it is associated with exactly one Node.

Therefore:

```text
Resource creation + Node association
```

is treated as **one canonical domain transition**.

Likewise:

```text
Resource termination + removal of Node association
```

is treated as the inverse canonical transition.

An unreferenced Resource found in persistence is not a dormant or detached Resource. It is:

```text
Dangling Resource
```

and reconciliation should treat it as invalid persisted state.

## 5. Why the current architecture rejects orphan Resources

The current project has no requirement for:

- an independent Resource library;
- Resource sharing;
- Resource identity surviving reassignment between Nodes;
- direct addressing of Resources outside the Node tree.

Disallowing orphan Resources therefore provides stronger invariants and simpler workflows:

```text
Resource exists
⇔
exactly one Node owns it
```

This simplifies:

- canonical Resource actions;
- Node deletion cascades;
- reconciliation;
- RuntimeBinding lookup;
- Addressing Layer boundaries;
- persistence constraints;
- UI representation.

## 6. Conditions for revisiting this idea

Reconsider legal orphan Resources if one or more of the following become concrete requirements:

1. Resources need to survive reassignment between Nodes while preserving `resourceId`.
2. Browser VFS gains a first-class Resource library independent of the tree.
3. Multiple Nodes need to reference the same Resource.
4. Import/synchronization requires long-lived Resources before Node placement is known.
5. Resource-level history/archive/trash must survive Node deletion independently.
6. Users need to directly address and manipulate Resources without going through a Node.

Until then, orphan support should remain an explicitly deferred architectural alternative rather than part of the domain model.
