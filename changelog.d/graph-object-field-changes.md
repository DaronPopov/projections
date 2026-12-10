---
section: fixes
---

- **A changed object field shows what changed in it** (#PR). The `graph` renderers drew a modified object-valued data field only as `payload changed`. An object that changed in one or two places now shows each place with its old and new values (`payload.Payment.API: → int OrderId`), as a list already did; one that changed in more places, or a generated value's basis, is still only named.
- **Field names keep their case** (#PR). A data field's name was lowercased, so `payload in Payment.API` read `payload in payment.api`. Only an identifier-shaped name (`testTokens`) is turned into words (`test tokens`); any other reads as written.
