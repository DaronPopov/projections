package main

// Whether a route below a mount is one the mount's pattern can reach.

import "strings"

// patternMatches reports whether a request for path can match a ServeMux pattern's path: segment by segment, a
// `{name}` matching any one, `{name...}` the rest and `{$}` the end; a pattern ending in a slash matches its subtree.
// A wildcard in path (a child route's own parameter) may match anything; a pattern naming a host isn't checked.
func patternMatches(pattern, path string) bool {
	if !strings.HasPrefix(pattern, "/") {
		return true
	}
	want, have := segments(pattern), segments(path)
	for i, segment := range want {
		switch {
		case strings.HasSuffix(segment, "...}"):
			return true
		case segment == "{$}":
			return i == len(have)
		case i >= len(have):
			return false
		case wildcard(segment) || wildcard(have[i]):
			continue
		case segment != have[i]:
			return false
		}
	}
	return strings.HasSuffix(pattern, "/") || len(have) == len(want)
}

// segments are a path's non-empty segments.
func segments(path string) []string {
	var out []string
	for _, segment := range strings.Split(path, "/") {
		if segment != "" {
			out = append(out, segment)
		}
	}
	return out
}

// wildcard reports whether a path segment is a parameter: `{id}`, `:id` or `*`.
func wildcard(segment string) bool {
	return strings.HasPrefix(segment, "{") || strings.HasPrefix(segment, ":") || segment == "*"
}

// matchesAll reports whether path can match every pattern.
func matchesAll(patterns []string, path string) bool {
	for _, pattern := range patterns {
		if !patternMatches(pattern, path) {
			return false
		}
	}
	return true
}
