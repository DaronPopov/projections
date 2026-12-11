package main

// Which functions a route reaches are components of their own, and which fold into their one caller.

import "go/types"

// drawn decides which functions are components of their own: of the functions the routes reach, those that serve
// a route, are called from another package, or are called from more than one function (or none, as one only a
// route's literal calls). Any other function has one caller, in its own package, and is folded into it, so its
// calls are drawn from that caller. The rule never depends on what a function reaches, so a function that gains a
// call changes one relationship, not the drawing of every route that reaches it.
func (f *flows) drawn(roles map[*types.Func]string, literals []*fnFacts) map[*types.Func]bool {
	callers := map[*types.Func]map[*types.Func]bool{}
	for _, fn := range f.order {
		for _, callee := range f.callees(f.funcs[fn]) {
			if callers[callee] == nil {
				callers[callee] = map[*types.Func]bool{}
			}
			callers[callee][fn] = true
		}
	}
	reachable := map[*types.Func]bool{}
	var queue []*types.Func
	visit := func(fn *types.Func) {
		if !reachable[fn] && f.funcs[fn] != nil {
			reachable[fn] = true
			queue = append(queue, fn)
		}
	}
	for _, fn := range f.order {
		if roles[fn] != "" {
			visit(fn)
		}
	}
	for _, literal := range literals {
		for _, callee := range f.callees(literal) {
			visit(callee)
		}
	}
	for len(queue) > 0 {
		fn := queue[0]
		queue = queue[1:]
		for _, callee := range f.callees(f.funcs[fn]) {
			visit(callee)
		}
	}
	drawn := map[*types.Func]bool{}
	foldable := map[*types.Func]bool{}
	foldedInto := map[*types.Func]int{}
	for fn := range reachable {
		only := callers[fn]
		folded := len(only) == 1
		for caller := range only {
			folded = folded && caller.Pkg() == fn.Pkg() && caller != fn
		}
		foldable[fn] = folded
		if folded {
			for caller := range only {
				foldedInto[caller]++
			}
		}
	}
	for fn := range reachable {
		folded := foldable[fn]
		// PROTOTYPE: a dispatcher (a function with more than maxFoldedCallees private callees) keeps its callees
		// drawn, so a subsystem behind a switch isn't hidden inside one component.
		for caller := range callers[fn] {
			if foldedInto[caller] > maxFoldedCallees {
				folded = false
			}
		}
		drawn[fn] = roles[fn] != "" || !folded
	}
	return drawn
}

// maxFoldedCallees is how many private, single-caller callees a function may absorb before they are drawn.
const maxFoldedCallees = 8
