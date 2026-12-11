# One model for Aspire app models

The `aspire/v0` vocabulary extends `architecture/v0` to represent an Aspire
AppHost's app model: the resources it declares and how they depend on each
other. The [`aspire-app-model`](../builtins/extractors/aspire-app-model.md)
extractor produces it from the AppHost's C# source, and the graph renderer's
`architecture` presentation draws it.

It adds no typed `data` fields. What it declares is what each relationship kind
means, and its label: the words a renderer draws on a relationship where it must
tell kinds apart.

## Entities

- `app-host` is one AppHost, a boundary around the resources it declares.
- Each resource is an entity whose kind is what its `Add*` method adds
  (`project`, `container`, `database`, `cache`, `broker`, `parameter` and so on;
  `resource` for an integration Projections doesn't know).

## Relationships

Each relationship's `data.via` lists the calls that make it, and
`data.conditional` is `true` when a condition or loop decides whether it is
made.

| Kind         | Label        | Meaning                                                                                                                                                |
| ------------ | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `references` | `references` | The resource is given the other's connection string or service-discovery endpoint at run time (`WithReference`, or a value of the other it is passed). |
| `waits-for`  | `waits for`  | The resource starts only once the other is running, healthy or finished (`WaitFor`, `WaitForStart`, `WaitForCompletion`).                              |
| `parent`     | `child of`   | The resource belongs to the other: a database its server adds (`AddDatabase`), or one `WithParentRelationship` puts under it.                          |
| `contains`   |              | An AppHost contains each resource it declares (drawn as its boundary).                                                                                 |

A label reads along the relationship, from its `from` to its `to` (`webfrontend`
`waits for` `webapi`), in plain words rather than the API that declares it:
`WithReference` and `WaitFor` read right only inside a line of C#. The labels
are declared in `relationshipKinds` of `vocabularies` in
[`packages/schemas/src/domains.ts`](../../packages/schemas/src/domains.ts) and
published as the `relationshipKind` definition of the vocabulary's JSON Schema
(each kind's `title` and `description`).

## Where labels are drawn

Most relationships carry no label: what a relationship is is usually clear from
the cards it joins. The kit's graph canvas labels relationships only where two
cards are joined by more than one kind, one way, as drawn (`kindsAmbiguous`): a
front end that both references and waits for its API. It draws those as one
arrow with one label naming each kind (`references · waits for`), or, where they
changed differently, an arrow and a label each, from the labels the extraction's
vocabularies declare, never from words made from a kind's identifier.

## Identity

A resource's ID is `<AppHost directory>:<name>` (just `<name>` for an AppHost at
the repository's root), since Aspire requires names to be unique within an
AppHost; an AppHost's is `app-host:<directory>`.
