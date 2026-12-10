---
section: behaviour-changes
---

- **Driving, keeping and framing the viewer** (#799): a script that called `projections view`'s `TOKEN/control/…` endpoints with only the link gets 403; drive it with `projections view …` or `projections mcp` instead. A bookmark or tab left open more than a day across a viewer's restarts, or across one that moved to another port (`--port`, or its own taken), needs the new link (`projections view current`). A host that relays the page's requests itself must send its `POST`s as `application/json`. An app that frames the viewer's page from a document that isn't on loopback sets `PROJECTIONS_VIEW_FRAME_ANCESTORS` to its origin or scheme.
