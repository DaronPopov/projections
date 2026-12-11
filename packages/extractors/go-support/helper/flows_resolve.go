package main

// Resolving holders (see flows_held.go) once every package is visited: routes, middleware and summaries that name a
// holder get what the module stores there.

import (
	"go/types"
	"sort"
	"strings"
)

// resolveHandler is a handler with its holders replaced by what the module stores there, and the middleware stored
// round those values. A constructor whose result holds something is replaced by it: the constructor runs before any
// request does. seen holds the holders being resolved, to stop one that holds itself; each is cleared once resolved, so
// a holder named again elsewhere (one middleware used for two prefixes) resolves again.
func (f *flows) resolveHandler(ref handlerRef, seen map[holder]bool) (handlerRef, []mwRef) {
	out := handlerRef{name: ref.name, lits: append([]*fnFacts(nil), ref.lits...)}
	var middleware []mwRef
	replaced := map[*types.Func]bool{}
	for _, h := range ref.held {
		if seen[h] {
			continue
		}
		seen[h] = true
		values := f.held[h]
		if v, ok := h.obj.(*types.Var); ok && h.result >= 0 {
			values = f.resultsOfStored(v, h.result, seen)
		}
		if fn, ok := h.obj.(*types.Func); ok && len(values) > 0 {
			replaced[fn] = true
		}
		for _, value := range values {
			inner, wrapped := f.resolveHandler(value.handler, seen)
			out.funcs = append(out.funcs, inner.funcs...)
			out.lits = append(out.lits, inner.lits...)
			middleware = append(middleware, f.resolveMiddleware(value.middleware, seen)...)
			middleware = append(middleware, wrapped...)
		}
		delete(seen, h)
	}
	// An interface method handles with its implementations; the handler keeps its name, even when none is found.
	for _, fn := range ref.funcs {
		if !replaced[fn] {
			out.funcs = append(out.funcs, f.concrete(fn)...)
		}
	}
	if len(ref.held) > 0 && len(out.funcs)+len(out.lits) > 0 {
		out.name = resolvedName(out)
	}
	return out, middleware
}

// resolvedName names a resolved handler by what handles with it: `Gateway.ServeHTTP`, or `inline` for a literal.
func resolvedName(h handlerRef) string {
	var names []string
	for _, fn := range h.funcs {
		names = append(names, displayName(fn))
	}
	if len(h.lits) > 0 {
		names = append(names, "inline")
	}
	return strings.Join(unique(names), " | ")
}

// resolveMiddleware replaces each middleware that names holders with one middleware per function or literal stored
// there, keeping its name when nothing is. What one resolves to runs where it does (its prefix).
func (f *flows) resolveMiddleware(in []mwRef, seen map[holder]bool) []mwRef {
	var out []mwRef
	for _, m := range in {
		for _, resolved := range f.resolveOne(m, seen) {
			resolved.prefix = m.prefix
			out = append(out, resolved)
		}
	}
	return out
}

func (f *flows) resolveOne(m mwRef, seen map[holder]bool) []mwRef {
	if len(m.held) == 0 {
		return f.concreteMiddleware(m)
	}
	ref := handlerRef{name: m.name, held: m.held}
	if m.fn != nil {
		ref.funcs = []*types.Func{m.fn}
	}
	if m.lit != nil {
		ref.lits = []*fnFacts{m.lit}
	}
	resolved, wrapped := f.resolveHandler(ref, seen)
	out := append([]mwRef(nil), wrapped...)
	for _, fn := range resolved.funcs {
		out = append(out, mwRef{name: displayName(fn), fn: fn})
	}
	for _, lit := range resolved.lits {
		out = append(out, mwRef{name: m.name, lit: lit})
	}
	if len(resolved.funcs)+len(resolved.lits) == 0 {
		out = append(out, mwRef{name: m.name})
	}
	return out
}

// resolveHeld runs once every package is visited, before anything reads the call graph: routes, middleware and
// function summaries that name a holder get what the module stores there.
func (f *flows) resolveHeld() {
	var literals []*fnFacts
	for _, reg := range f.registrations {
		handler, wrapped := f.resolveHandler(reg.handler, map[holder]bool{})
		reg.handler = handler
		reg.middleware = append(f.resolveMiddleware(reg.middleware, map[holder]bool{}), wrapped...)
		literals = append(append(literals, reg.handler.lits...), middlewareLiterals(reg.middleware)...)
	}
	for i := range f.uses {
		f.uses[i].middleware = f.resolveMiddleware(f.uses[i].middleware, map[holder]bool{})
		literals = append(literals, middlewareLiterals(f.uses[i].middleware)...)
	}
	for _, r := range f.routers {
		r.parentMW = f.resolveMiddleware(r.parentMW, map[holder]bool{})
		literals = append(literals, middlewareLiterals(r.parentMW)...)
	}
	for i := range f.mounts {
		f.mounts[i].middleware = f.resolveMiddleware(f.mounts[i].middleware, map[holder]bool{})
		literals = append(literals, middlewareLiterals(f.mounts[i].middleware)...)
	}
	merged := map[*fnFacts]bool{}
	for _, fn := range f.order {
		f.mergeHeld(f.funcs[fn], merged)
	}
	for _, literal := range literals {
		f.mergeHeld(literal, merged)
	}
	f.literals = literals
}

// concreteMiddleware is m, or for an interface method one middleware per implementation, each keeping m's name.
func (f *flows) concreteMiddleware(m mwRef) []mwRef {
	if m.fn == nil {
		return []mwRef{m}
	}
	var out []mwRef
	for _, fn := range f.concrete(m.fn) {
		out = append(out, mwRef{name: m.name, fn: fn})
	}
	if len(out) == 0 {
		return []mwRef{{name: m.name}}
	}
	return out
}

func middlewareLiterals(middleware []mwRef) []*fnFacts {
	var out []*fnFacts
	for _, m := range middleware {
		if m.lit != nil {
			out = append(out, m.lit)
		}
	}
	return out
}

// mergeHeld makes a function that calls through holders call what the module stores there: their functions, and what
// their literals do, as a closure's calls are its writer's.
func (f *flows) mergeHeld(facts *fnFacts, merged map[*fnFacts]bool) {
	if merged[facts] {
		return
	}
	merged[facts] = true
	for _, h := range sortedHolders(facts.held) {
		resolved, wrapped := f.resolveHandler(handlerRef{held: []holder{h}}, map[holder]bool{})
		for _, fn := range resolved.funcs {
			facts.calls[fn] = true
		}
		lits := resolved.lits
		for _, m := range wrapped {
			if m.fn != nil {
				facts.calls[m.fn] = true
			}
			if m.lit != nil {
				lits = append(lits, m.lit)
			}
		}
		for _, lit := range lits {
			f.mergeHeld(lit, merged)
			facts.absorb(lit)
		}
	}
}

// absorb adds what other does to what facts does.
func (facts *fnFacts) absorb(other *fnFacts) {
	for fn := range other.calls {
		facts.calls[fn] = true
	}
	for fn := range other.dynamic {
		facts.dynamic[fn] = true
	}
	for key := range other.sinks {
		facts.sinks[key] = true
		if facts.access[key] == nil {
			facts.access[key] = map[string]bool{}
		}
		for kind := range other.access[key] {
			facts.access[key][kind] = true
		}
	}
	for key, provider := range other.flags {
		facts.flags[key] = provider
	}
	// Its calls' constant arguments, so a flag key it passes to a wrapper gates facts (see propagateFlags); a
	// parameter of other's isn't one of facts'.
	for _, call := range other.args {
		absorbed := callArgs{callee: call.callee}
		for _, arg := range call.args {
			arg.param = -1
			absorbed.args = append(absorbed.args, arg)
		}
		facts.args = append(facts.args, absorbed)
	}
}

// sortedHolders lists a set of holders in a stable order: by position, then result.
func sortedHolders(set map[holder]bool) []holder {
	out := make([]holder, 0, len(set))
	for h := range set {
		out = append(out, h)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].pos() != out[j].pos() {
			return out[i].pos() < out[j].pos()
		}
		return out[i].result < out[j].result
	})
	return out
}
