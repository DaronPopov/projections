package main

// Settling route discovery: which routers each alias holds, how each router is mounted, and the routes they serve.

import (
	"go/types"
	"sort"
)

// settle solves the points-to analysis: every alias holds the routers that flow to it. Links are made in the order
// routers were made, never a map's, so a route reached through several parents lists its middleware in one order.
func (f *flows) settle() {
	for _, call := range f.dispatched {
		for _, fn := range f.implementations(call.method) {
			signature := fn.Type().(*types.Signature)
			if call.index < signature.Params().Len() {
				flow(f.varAlias(signature.Params().At(call.index)), call.value)
			}
		}
	}
	// An interface method's result holds what its implementations' results hold.
	var dispatchedResults []resultKey
	for key := range f.results {
		if signature := key.fn.Type().(*types.Signature); signature.Recv() != nil && types.IsInterface(signature.Recv().Type()) {
			dispatchedResults = append(dispatchedResults, key)
		}
	}
	sort.Slice(dispatchedResults, func(i, j int) bool {
		a, b := dispatchedResults[i], dispatchedResults[j]
		return a.fn.FullName() < b.fn.FullName() || a.fn.FullName() == b.fn.FullName() && a.index < b.index
	})
	for _, key := range dispatchedResults {
		for _, fn := range f.implementations(key.fn) {
			flow(f.results[key], f.resultAlias(fn, key.index))
		}
	}
	var all []*alias
	seen := map[*alias]bool{}
	var collect func(a *alias)
	collect = func(a *alias) {
		if a == nil || seen[a] {
			return
		}
		seen[a] = true
		all = append(all, a)
		for _, next := range a.flows {
			collect(next)
		}
	}
	for _, a := range f.vars {
		collect(a)
	}
	for _, a := range f.results {
		collect(a)
	}
	for _, reg := range f.registrations {
		collect(reg.alias)
	}
	for _, m := range f.mounts {
		collect(m.parent)
		collect(m.child)
	}
	for _, u := range f.uses {
		collect(u.alias)
	}
	for _, r := range f.routers {
		collect(r.parent)
	}
	collect(f.defaultServeMux)
	for _, a := range f.aliases {
		collect(a)
	}
	work := append([]*alias(nil), all...)
	for len(work) > 0 {
		a := work[len(work)-1]
		work = work[:len(work)-1]
		for _, next := range a.flows {
			grew := false
			for r := range a.points {
				if !next.points[r] {
					next.points[r] = true
					grew = true
				}
			}
			if grew {
				work = append(work, next)
			}
		}
	}
	// An alias no router reaches (a parameter of a function only tests call, a receiver of unknown origin) holds a
	// router of its own, a root, so what's registered on it keeps its own path.
	implicit := func(a *alias, framework string) {
		if a != nil && len(a.points) == 0 {
			a.points[f.newRouter(framework)] = true
		}
	}
	for _, reg := range f.registrations {
		if reg.unless == nil || len(reg.unless.points) == 0 {
			implicit(reg.alias, reg.framework)
		}
	}
	for _, m := range f.mounts {
		implicit(m.parent, "")
	}
	for _, r := range f.routers {
		if r.parent != nil {
			implicit(r.parent, r.framework)
			for _, parent := range sortedRouters(r.parent.points, f.routers) {
				if parent != r {
					r.links = append(r.links, routerLink{parent, r.parentPrefix, r.parentMW, methodSet{methods: r.parentMethods}, ""})
				}
			}
		}
	}
	for _, m := range f.mounts {
		for _, parent := range sortedRouters(m.parent.points, f.routers) {
			for _, child := range sortedRouters(m.child.points, f.routers) {
				if parent != child {
					child.links = append(child.links, routerLink{parent, m.prefix, m.middleware, m.methods, m.pattern})
				}
			}
		}
	}
	for _, u := range f.uses {
		for r := range u.alias.points {
			r.middleware = append(r.middleware, u.middleware...)
		}
	}
}
