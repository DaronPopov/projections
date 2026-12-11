package main

// Which functions are drawn, route groups, and the extraction document.

import (
	"go/types"
	"sort"
	"strings"
)

// routeGroupMinimum is how many routes must share a group's prefix for it to become a boundary.
const routeGroupMinimum = 2

// groupRoutes draws routes that share their leading path segments in a boundary: the first segment, and the next
// while the segment is `api` or a version (`/api/v1/items`), so a large API folds into its resources.
func groupRoutes(g *graph, routes []*route) {
	groups := map[string][]*route{}
	for _, r := range routes {
		if prefix := groupPrefix(r.path); prefix != "" {
			groups[prefix] = append(groups[prefix], r)
		}
	}
	for prefix, members := range groups {
		if len(members) < routeGroupMinimum {
			continue
		}
		id := "routes:" + prefix
		g.entity(&flowEntity{ID: id, Kind: "module", Label: prefix, Data: map[string]any{"prefix": prefix}})
		for _, r := range members {
			g.relate("contains", id, routeID(r), nil)
		}
	}
}

// maxGroupSegments bounds how many leading segments name a route group.
const maxGroupSegments = 3

func groupPrefix(path string) string {
	if !strings.HasPrefix(path, "/") {
		return ""
	}
	segments := strings.Split(strings.Trim(path, "/"), "/")
	var kept []string
	for _, segment := range segments {
		if segment == "" || strings.ContainsAny(segment, "{}:*") || len(kept) == maxGroupSegments {
			break
		}
		kept = append(kept, segment)
		if !(segment == "api" || isVersion(segment)) {
			break
		}
	}
	// A path that is only its prefix (`/items` beside `/items/{id}`) belongs with it.
	if len(kept) == 0 {
		return ""
	}
	return "/" + strings.Join(kept, "/")
}

func isVersion(segment string) bool {
	return len(segment) > 1 && segment[0] == 'v' && isDigits(segment[1:])
}

// document is the architecture/v0 extraction, sorted.
func (f *flows) document(g *graph, frameworks []string, reaches map[string][]string) map[string]any {
	entities := make([]*flowEntity, 0, len(g.entities))
	for _, e := range g.entities {
		entities = append(entities, e)
	}
	sort.Slice(entities, func(i, j int) bool { return entities[i].ID < entities[j].ID })
	relationships := make([]*flowRelationship, 0, len(g.relationships))
	for _, r := range g.relationships {
		relationships = append(relationships, r)
	}
	sort.Slice(relationships, func(i, j int) bool { return relationships[i].ID < relationships[j].ID })
	if frameworks == nil {
		frameworks = []string{}
	}
	document := map[string]any{
		"protocolVersion": 0,
		"schema":          "architecture/v0",
		"entities":        entities,
		"relationships":   relationships,
		"metadata": map[string]any{"ecosystem": "go", "module": f.program.Module, "frameworks": frameworks,
			// What each route reaches, derived from the relationships: a fact about the flows, never a change of its own.
			"reaches": reaches},
	}
	// What this extraction leaves out, beyond what the extractor always does (see mountings).
	if len(f.limitations) > 0 {
		document["metadata"].(map[string]any)["limitations"] = unique(f.limitations)
	}
	return document
}

// resolveSQL names the database generic SQL sinks reach: the one the module's drivers name, when they name one.
func (f *flows) resolveSQL() {
	if len(f.drivers) == 1 {
		for only := range f.drivers {
			f.sqlName = only
		}
	}
}

// system is what a sink reaches, its SQL database named (see resolveSQL).
func (f *flows) system(s *sink) string {
	if s.kind == sinkDatabase && s.system == sqlSystem && f.sqlName != "" {
		return f.sqlName
	}
	return s.system
}

// packageLabel names a package by its directory in the module, or its name for the module's own.
func (f *flows) packageLabel(pkg *types.Package) string {
	if f.program.Module != "" {
		if rest, ok := strings.CutPrefix(pkg.Path(), f.program.Module+"/"); ok {
			return rest
		}
		if pkg.Path() == f.program.Module {
			return pkg.Name()
		}
	}
	return pkg.Path()
}

// shortName names a function within its package: `listItems`, or `Handler.List` for a method.
func shortName(fn *types.Func) string {
	if name := receiverName(fn); name != "" {
		return name + "." + fn.Name()
	}
	return fn.Name()
}

func slug(text string) string {
	var b strings.Builder
	dash := false
	for _, r := range strings.ToLower(text) {
		if r >= 'a' && r <= 'z' || r >= '0' && r <= '9' || r == '.' {
			b.WriteRune(r)
			dash = false
		} else if !dash && b.Len() > 0 {
			b.WriteByte('-')
			dash = true
		}
	}
	return strings.TrimSuffix(b.String(), "-")
}

func sortedKeys[V any](m map[string]V) []string {
	out := make([]string, 0, len(m))
	for key := range m {
		out = append(out, key)
	}
	sort.Strings(out)
	return out
}

// ordered removes repeats, keeping the first of each: middleware runs in order.
func ordered(values []string) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, value := range values {
		if !seen[value] {
			seen[value] = true
			out = append(out, value)
		}
	}
	return out
}
