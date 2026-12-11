---
section: behaviour-changes
---

- **`dotnet-di` writes a keyed service's `data.key` as C# writes the key** (#835): `"paypal"`, `42`, `PaymentKind.Card`, `typeof(Gateway)` or `Route { Name = "orders" }`, where it wrote the key's identity (`System.Private.CoreLib:System.String:paypal`). The service's ID still carries the identity, so matching is unchanged, but a comparison against an extraction from an earlier release reports each keyed service's `key` as modified, and a rule or script that read the identity from `data.key` should read it from the ID instead.
