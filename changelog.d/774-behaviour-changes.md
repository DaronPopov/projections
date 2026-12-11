---
section: behaviour-changes
---

- **openapi-spec: an operation's own parameters, and the properties of objects its body and responses declare in place, are members of their own** (#774). An operation spelled them all out in its signature, so zulip's `POST /register` was one signature of about 300 inline fields, and adding one setting was a small highlight inside it; a constraint on one repeated query parameter modified 16 operations. Now each is a `parameter` or `property` entity the operation contains (`operation:listPets query status`, `operation:register 200 queue_id`), as a named schema's properties are, and the operation's signature names its parameters and reads such an object as `{…}`: `listPets(limit, status) → 200: Pet[]`, `register(apply_markdown) → 200: {…}`. A field added to a response is one added row, and the operation is unchanged. Comparisons across this release show every operation with parameters or inline objects as modified once, since their signatures change.
