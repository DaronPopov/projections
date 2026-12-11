---
section: renderers
---

- **Two kinds of relationship between the same two cards are drawn as one labelled arrow** (#739). Relationships still carry no labels, except where their kinds would otherwise be ambiguous: a front end that both references and waits for its API is drawn as one arrow labelled `references · waits for`, in its change's hue in the diff; where the two changed differently (an unchanged reference beside a removed wait) each keeps its own arrow and label. The words are the labels the extraction's vocabulary declares, never words made from a kind's name, and a label with no room is left out with a note under the drawing. Every renderer drawn on the kit's graph canvas follows this one rule (`kindsAmbiguous`).
