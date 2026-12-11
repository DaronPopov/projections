package main

import (
	"fmt"
	"testing"
)

// mountedIn is a router reached from ways roots, each at its own prefix, directly or through one router between.
func mountedIn(ways int, between bool) (*flows, *router) {
	f := &flows{}
	parent := f.newRouter("chi")
	if !between {
		parent = nil
	}
	leaf := f.newRouter("chi")
	target := leaf
	if between {
		target = parent
		leaf.links = append(leaf.links, routerLink{parent: parent, prefix: "/leaf"})
	}
	for i := 0; i < ways; i++ {
		root := f.newRouter("chi")
		target.links = append(target.links, routerLink{parent: root, prefix: fmt.Sprintf("/p%d", i)})
	}
	return f, leaf
}

// Past maxMountings, the ways a router is reached are left out the same whether it is mounted directly or through a
// router between, and a limitation says so; equivalent ways count once.
func TestMountingsAreBoundedAcrossLinksAndReported(t *testing.T) {
	for _, between := range []bool{false, true} {
		f, leaf := mountedIn(maxMountings+1, between)
		got := f.mountings(leaf, map[*router][]mounting{}, map[*router]bool{})
		if len(got) != maxMountings || len(f.limitations) != 1 {
			t.Errorf("between %v: %d mountings and limitations %q, want %d and one", between, len(got), f.limitations, maxMountings)
		}
	}
	f := &flows{}
	root, leaf := f.newRouter("chi"), f.newRouter("chi")
	leaf.links = []routerLink{{parent: root, prefix: "/api"}, {parent: root, prefix: "/api"}}
	if got := f.mountings(leaf, map[*router][]mounting{}, map[*router]bool{}); len(got) != 1 {
		t.Errorf("two equivalent ways: %d mountings, want 1", len(got))
	}
}

// A ServeMux pattern's GET matches HEAD on either side of a mount; gorilla's methods match exactly.
func TestMountMethodsIntersectWithServeMuxHead(t *testing.T) {
	for _, c := range []struct {
		name     string
		admit    methodSet
		method   string
		serveMux bool
		want     []string
	}{
		{"HEAD mount, ServeMux GET route", methodSet{[]string{"HEAD"}, true}, "GET", true, []string{"HEAD"}},
		{"GET mount, ServeMux HEAD route", methodSet{[]string{"GET"}, true}, "HEAD", true, []string{"HEAD"}},
		{"GET mount, route for any method", methodSet{[]string{"GET"}, true}, methodAny, true, []string{"GET"}},
		{"gorilla GET, route for POST", methodSet{[]string{"GET"}, false}, "POST", false, nil},
		{"gorilla GET, route for HEAD", methodSet{[]string{"GET"}, false}, "HEAD", false, nil},
	} {
		if got := allowed(c.admit, c.method, c.serveMux); fmt.Sprint(got) != fmt.Sprint(c.want) {
			t.Errorf("%s: allowed = %v, want %v", c.name, got, c.want)
		}
	}
}

// A mount without StripPrefix reaches only the child routes whose paths its pattern matches.
func TestPatternsMatchSegmentBySegment(t *testing.T) {
	for _, c := range []struct {
		pattern, path string
		want          bool
	}{
		{"/api/", "/api/status", true},
		{"/api/", "/status", false},
		{"/api/", "/api", true},
		{"/api", "/api/status", false},
		{"/users/{id}", "/users/7", true},
		{"/files/{path...}", "/files/a/b", true},
		{"/{$}", "/", true},
		{"/{$}", "/x", false},
		{"/api/", "/{rest}", true},
		{"example.com/api/", "/status", true},
	} {
		if got := patternMatches(c.pattern, c.path); got != c.want {
			t.Errorf("patternMatches(%q, %q) = %v, want %v", c.pattern, c.path, got, c.want)
		}
	}
}
