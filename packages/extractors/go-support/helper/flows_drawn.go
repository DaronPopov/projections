package main

// Which functions a route reaches are components of their own, and which fold into their one caller.

import "go/types"

// maxFoldedCallees is the most functions one function folds in. A dispatcher with more (a switch over job kinds,
// each a private function) keeps them drawn, so a subsystem behind it isn't hidden inside one component.
const maxFoldedCallees = 8

// drawn decides which functions are components of their own: of the functions the routes reach, those that serve
// a route, are called from another package, are called from more than one function (or none), or are called by a
// route's or a middleware's literal, and the callees of a function that would fold in more than maxFoldedCallees. A
// literal is drawn as its route, so a function it calls folded into another caller would have its calls drawn twice. Any other
// function has one caller, in its own package, and is folded into it, so its calls are drawn from that caller. The
// rule never depends on what a function reaches, so a function that gains a call changes one relationship, not the
// drawing of every route that reaches it.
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
	calledByLiteral := map[*types.Func]bool{}
	for _, literal := range literals {
		for _, callee := range f.callees(literal) {
			calledByLiteral[callee] = true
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
	// The one caller each foldable function would fold into, and how many each caller would fold in.
	into := map[*types.Func]*types.Func{}
	folds := map[*types.Func]int{}
	for fn := range reachable {
		if caller := soleCaller(fn, callers[fn]); caller != nil && roles[fn] == "" && !calledByLiteral[fn] {
			into[fn] = caller
			folds[caller]++
		}
	}
	drawn := map[*types.Func]bool{}
	for fn := range reachable {
		caller, folded := into[fn]
		drawn[fn] = !folded || folds[caller] > maxFoldedCallees
	}
	return drawn
}

// soleCaller is the one function that calls fn, when it is another function in fn's package, or nil.
func soleCaller(fn *types.Func, callers map[*types.Func]bool) *types.Func {
	if len(callers) != 1 {
		return nil
	}
	for caller := range callers {
		if caller.Pkg() == fn.Pkg() && caller != fn {
			return caller
		}
	}
	return nil
}

// folds names, for each drawn function, the functions folded into it (directly, or through another folded function),
// sorted, so adding or removing a private helper changes its owner rather than vanishing.
func (f *flows) folds(drawn map[*types.Func]bool) map[*types.Func][]string {
	out := map[*types.Func][]string{}
	for fn, isDrawn := range drawn {
		if !isDrawn {
			continue
		}
		seen := map[*types.Func]bool{fn: true}
		stack := []*types.Func{fn}
		var names []string
		for len(stack) > 0 {
			current := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			for _, callee := range f.callees(f.funcs[current]) {
				if seen[callee] || drawn[callee] || f.funcs[callee] == nil {
					continue
				}
				seen[callee] = true
				names = append(names, shortName(callee))
				stack = append(stack, callee)
			}
		}
		if len(names) > 0 {
			out[fn] = unique(names)
		}
	}
	return out
}
