---
section: behaviour-changes
---

- **The architecture renderer nests by containment, whatever the container's kind** (#753). Only `module`, `package` and `app-host` entities became boundaries, so a custom extractor's `service` holding its endpoints drew as a card with an arrow to each child. Any entity that takes part only in `contains` relationships, to children nothing else contains, is now drawn as a boundary round them; a container with any other relationship is still a card.
