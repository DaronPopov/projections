---
section: behaviour-changes
---

- **`diff-clipping` also fails cut glyphs and text out of its box** (#297). It reports glyphs that an ancestor's `overflow` cuts part of, even in text truncated with an ellipsis (a box trimmed to its capitals and baseline with `text-box` that hides its overflow cuts its descenders), and a line of text that runs past the side of its box, such as a line number wider than its gutter. A custom renderer that does either now fails the check: pad a trimmed box back to its line height (the kit's `pk-label` does) or clip it only across, and size a box for its text.
