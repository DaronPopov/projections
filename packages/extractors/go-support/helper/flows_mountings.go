package main

// How each router is reached from the roots, and the routes the registrations make.

import (
	"sort"
	"strings"
)

// mounting is one way a router is reached from a root: the prefix and the middleware applied along it.
type mounting struct {
	prefix     string
	middleware []mwRef
	// methods are the methods that reach the router this way, or nil for any (see allowed).
	methods []string
}

// maxMountings bounds the ways one router is reached, so a router mounted in many places can't multiply its routes
// without bound.
const maxMountings = 16

// mountings lists how r is reached from the roots, memoized; a cycle ends a path.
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
	for _, link := range r.links {
		for _, above := range f.mountings(link.parent, memo, visiting) {
			prefix := joinPath(above.prefix, link.prefix)
			middleware := append(append(append([]mwRef(nil), above.middleware...), link.middleware...), scoped(r.middleware, prefix)...)
			out = append(out, mounting{prefix, middleware, narrowed(above.methods, link.methods)})
			if len(out) >= maxMountings {
				break
			}
		}
	}
	if len(out) == 0 {
		out = []mounting{{"", scoped(r.middleware, ""), nil}}
	}
	memo[r] = out
	return out
}

// allowed are the methods a registration for method serves when it's reached only for the methods in only (any, when
// nil): a route for any method serves those methods, and one for another method none. A ServeMux pattern for GET
// matches HEAD too.
func allowed(only []string, method string) []string {
	if only == nil {
		return []string{method}
	}
	if method == methodAny {
		return append([]string(nil), only...)
	}
	for _, permitted := range only {
		if permitted == method || permitted == "GET" && method == "HEAD" {
			return []string{method}
		}
	}
	return nil
}

// narrowed are the methods that reach a router through a mount for inner below one for outer (each nil for any).
func narrowed(outer, inner []string) []string {
	if inner == nil {
		return outer
	}
	if outer == nil {
		return inner
	}
	narrow := []string{}
	for _, method := range inner {
		narrow = append(narrow, allowed(outer, method)...)
	}
	return narrow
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
				var methods []string
				for _, method := range reg.methods {
					methods = append(methods, allowed(m.methods, method)...)
				}
				for _, method := range methods {
					path := joinPath(m.prefix, reg.path)
					if path == "" {
						path = "/"
					}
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
