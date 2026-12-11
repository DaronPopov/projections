---
section: renderers
---

- **Graph: a label in words is set in sans** (#770). The `graph`, `graph-horizontal`, `dag` and `architecture` renderers drew every card label in monospace, including human names such as a scheduled task's "Refresh upcoming and missing episodes". A label now takes its font by the rule the `code-font` check uses: words in sans, code (`TmdbRefreshUpcomingEpisodes`) in monospace.
