package main

import "testing"

// A router reached through several parents links to them in the order they were made, so a route they share lists
// its middleware in one order, extraction after extraction.
func TestLinksFollowTheOrderRoutersWereMade(t *testing.T) {
	const parentCount, attempts = 6, 40
	for attempt := 0; attempt < attempts; attempt++ {
		f := &flows{}
		parents := f.alias()
		var made []*router
		for i := 0; i < parentCount; i++ {
			parent := f.newRouter("chi")
			made = append(made, parent)
			parents.points[parent] = true
		}
		group := f.newRouter("chi")
		group.parent = parents
		mounted := f.newRouter("chi")
		child := f.alias()
		child.points[mounted] = true
		f.mounts = append(f.mounts, mount{parent: parents, child: child})
		f.settle()
		for _, r := range []*router{group, mounted} {
			if len(r.links) != parentCount {
				t.Fatalf("got %d links, want %d", len(r.links), parentCount)
			}
			for i, link := range r.links {
				if link.parent != made[i] {
					t.Fatalf("attempt %d: link %d is to parent %p, want %p", attempt, i, link.parent, made[i])
				}
			}
		}
	}
}
