---
section: behaviour-changes
---

- **The `touching` check also fails overlapping SVG text** (#421). Text one unit draws in SVG that is painted over its other text (a card's kind line run into the detail at its right) now fails `projections check`; cut each part to the room it has, as the kit's `cardTopLine` does.
