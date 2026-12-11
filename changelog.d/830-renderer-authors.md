---
section: renderer-authors
---

- **A `Group` sets bare content in from its edge** (#830). Anything in a group's body that isn't a card, a group, a card grid, a kit table (`DataTable`) or a `Fold` (a `MatrixGrid`, a list, words) now keeps the header band's inset from the group's edge, as cards do, so it no longer touches the group's sides and bottom. A group whose body is your own rows, which pad their cells and should run edge to edge as a table's do, takes the new `flush` prop. The `frame-edges` check now fails text that touches the sides of the group or card that frames it, and an edged box (a matrix's cell) against a group's bottom.
