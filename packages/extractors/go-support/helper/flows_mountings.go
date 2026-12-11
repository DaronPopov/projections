package main

// How each router is reached from the roots, and the routes the registrations make.

import (
	"fmt"
	"sort"
	"strings"
)

// mounting is one way a router is reached from a root: the prefix and the middleware applied along it, the methods
// that reach it (see methodSet), and the patterns, from the root, a route below must match (see patternMatches).
type mounting struct {
	prefix     string
	middleware []mwRef
	methods    methodSet
	patterns   []string
}

// key identifies equivalent mountings, which reach the same routes the same way.
func (m mounting) key() string {
	parts := []string{m.prefix, m.methods.key(), strings.Join(m.patterns, ",")}
	for _, mw := range m.middleware {
		name := mw.name
		if mw.fn != nil {
			name = mw.fn.FullName()
		}
		parts = append(parts, name+"@"+mw.prefix)
	}
	return strings.Join(parts, "|")
}

// maxMountings bounds the ways one router is reached, so a router mounted in many places can't multiply its routes
// without bound.
const maxMountings = 16

// mountings lists how r is reached from the roots, memoized; a cycle ends a path. Equivalent ways are one; past
// maxMountings, across all of r's links, the rest are left out and a limitation says so.
func (f *flows) mountings(r *router, memo map[*router][]mounting, visiting map[*router]bool) []mounting {
	if found, ok := memo[r]; ok {
		return found
	}
	if visiting[r] {
		return nil
	}
	visiting[r] = true
	defer delete(visiting, r)
	var out []mounting
	seen := map[string]bool{}
	omitted := 0
	for _, link := range r.links {
		for _, above := range f.mountings(link.parent, memo, visiting) {
			prefix := joinPath(above.prefix, link.prefix)
			middleware := append(append(append([]mwRef(nil), above.middleware...), link.middleware...), scoped(r.middleware, prefix)...)
			patterns := above.patterns
			if link.pattern != "" {
				patterns = append(append([]string(nil), above.patterns...), joinPath(above.prefix, link.pattern))
			}
			m := mounting{prefix, middleware, narrowed(above.methods, link.methods), patterns}
			if seen[m.key()] {
				continue
			}
			seen[m.key()] = true
			if len(out) >= maxMountings {
				omitted++
				continue
			}
			out = append(out, m)
		}
	}
	if omitted > 0 {
		f.limitations = append(f.limitations, fmt.Sprintf(
			"A router mounted at %s and %d other ways is drawn at its first %d; the routes below the other %d aren't shown.",
			out[0].prefix, len(out)+omitted-1, maxMountings, omitted))
	}
	if len(out) == 0 {
		out = []mounting{{"", scoped(r.middleware, ""), methodSet{}, nil}}
	}
	memo[r] = out
	return out
}

// scoped is a router's middleware where the router is mounted at prefix: a middleware's own prefix, relative to its
// router, from the root.
func scoped(middleware []mwRef, prefix string) []mwRef {
	out := make([]mwRef, 0, len(middleware))
	for _, m := range middleware {
		if m.prefix != "" {
			m.prefix = joinPath(prefix, m.prefix)
		}
		out = append(out, m)
	}
	return out
}

// runsFor is the middleware that runs for a request to path: all but those for a prefix path isn't below.
func runsFor(middleware []mwRef, path string) []mwRef {
	var out []mwRef
	for _, m := range middleware {
		if m.prefix == "" || below(path, m.prefix) {
			out = append(out, m)
		}
	}
	return out
}

// below reports whether path is prefix or below it, segment by segment: `/api/users` is below `/api`, `/apix` isn't.
func below(path, prefix string) bool {
	trimmed := strings.TrimRight(prefix, "/")
	return trimmed == "" || path == trimmed || strings.HasPrefix(path, trimmed+"/")
}

// route is one method and path, with every registration of it.
type route struct {
	method, path string
	frameworks   map[string]bool
	handlers     []handlerRef
	middleware   []mwRef
	file         string
	line         int
}

func (f *flows) routes() []*route {
	memo := map[*router][]mounting{}
	byID := map[string]*route{}
	for _, reg := range f.registrations {
		if reg.unless != nil && len(reg.unless.points) > 0 {
			continue
		}
		routers := sortedRouters(reg.alias.points, f.routers)
		for _, r := range routers {
			for _, m := range f.mountings(r, memo, map[*router]bool{}) {
				path := joinPath(m.prefix, reg.path)
				if path == "" {
					path = "/"
				}
				if !matchesAll(m.patterns, path) {
					continue
				}
				var methods []string
				for _, method := range reg.methods {
					methods = append(methods, allowed(m.methods, method, reg.framework == netHTTP.name)...)
				}
				for _, method := range methods {
					id := method + " " + path
					found := byID[id]
					if found == nil {
						found = &route{method: method, path: path, frameworks: map[string]bool{}, file: reg.file, line: reg.line}
						byID[id] = found
					}
					found.frameworks[reg.framework] = true
					found.handlers = append(found.handlers, reg.handler)
					found.middleware = append(found.middleware, runsFor(m.middleware, path)...)
					found.middleware = append(found.middleware, reg.middleware...)
				}
			}
		}
	}
	out := make([]*route, 0, len(byID))
	for _, r := range byID {
		out = append(out, r)
	}
	sort.Slice(out, func(i, j int) bool { return routeID(out[i]) < routeID(out[j]) })
	return out
}

// sortedRouters lists a set of routers in the order they were made, for determinism.
func sortedRouters(set map[*router]bool, order []*router) []*router {
	var out []*router
	for _, r := range order {
		if set[r] {
			out = append(out, r)
		}
	}
	return out
}

func routeID(r *route) string { return "route:" + r.method + " " + r.path }
