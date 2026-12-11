package main

// Which request methods reach a route through the mounts above it.

import "strings"

// methodSet is the request methods a mount or a group admits: any, when methods is nil. serveMux says they are a
// ServeMux pattern's, whose GET matches HEAD too; other routers (gorilla's Methods) match exactly.
type methodSet struct {
	methods  []string
	serveMux bool
}

// key spells a method set for deduplicating mountings.
func (s methodSet) key() string {
	if s.methods == nil {
		return "*"
	}
	mux := ""
	if s.serveMux {
		mux = "+"
	}
	return mux + strings.Join(s.methods, ",")
}

func (s methodSet) has(method string) bool {
	for _, m := range s.methods {
		if m == method {
			return true
		}
	}
	return false
}

// allowed are the methods a registration for method serves when it's reached only through admit: a route for any
// method serves admit's methods, one for a method admit has serves it, and one matching HEAD through GET (a ServeMux
// pattern on either side) serves HEAD; else none.
func allowed(admit methodSet, method string, serveMux bool) []string {
	switch {
	case admit.methods == nil:
		return []string{method}
	case method == methodAny:
		return append([]string(nil), admit.methods...)
	case admit.has(method):
		return []string{method}
	case method == "HEAD" && admit.serveMux && admit.has("GET"):
		return []string{method}
	case method == "GET" && serveMux && admit.has("HEAD"):
		return []string{"HEAD"}
	}
	return nil
}

// narrowed are the methods that reach a router through a mount admitting inner below one admitting outer: the
// methods both match, GET matching HEAD only where both are ServeMux patterns.
func narrowed(outer, inner methodSet) methodSet {
	switch {
	case inner.methods == nil:
		return outer
	case outer.methods == nil:
		return inner
	}
	narrow := methodSet{methods: []string{}, serveMux: outer.serveMux && inner.serveMux}
	for _, method := range inner.methods {
		for _, kept := range allowed(outer, method, inner.serveMux) {
			if !narrow.has(kept) {
				narrow.methods = append(narrow.methods, kept)
			}
		}
	}
	return narrow
}
