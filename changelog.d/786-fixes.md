---
section: fixes
---

- **Graph routes drawn differently keep their own ports when one is untangled** (#786). Routes out of one card that are drawn differently (a changed dependency beside an unchanged one) leave from ports of their own, but untangling the routes converging on a card could send one along the layout engine's own course, which leaves from the middle of the card's face: on another route's port, hiding that route's first leg. Such a move is now refused, since a hidden line is worse than a crossing. A Composer monorepo's billing package showed it; terraform-modules-nat-per-az's added route now leaves from its own port too.
