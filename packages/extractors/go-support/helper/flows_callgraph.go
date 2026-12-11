package main

// The call graph over the summaries: module calls, interface calls resolved by class hierarchy analysis, and the sinks each function reaches.

import (
	"go/token"
	"go/types"
	"sort"
)

// use records a reference to fn in facts; for a function outside the module it reports the sink it reaches, if any.
func (f *flows) use(facts *fnFacts, fn *types.Func) (sinkCall, bool) {
	fn = fn.Origin()
	if fn.Pkg() == nil {
		return sinkCall{}, false
	}
	if f.program.Matched[fn.Pkg().Path()] {
		if signature := fn.Type().(*types.Signature); signature.Recv() != nil && types.IsInterface(signature.Recv().Type()) {
			facts.dynamic[fn] = true
		} else {
			facts.calls[fn] = true
		}
		return sinkCall{}, false
	}
	return classifySink(fn)
}

// sink registers a sink and returns its key.
func (f *flows) sink(kind, system, client string) string {
	s := &sink{kind: kind, system: system, clients: map[string]bool{}}
	if known, ok := f.sinks[s.key()]; ok {
		s = known
	} else {
		f.sinks[s.key()] = s
	}
	s.clients[client] = true
	return s.key()
}

// newFacts starts the summary of a function or literal.
func newFacts(obj *types.Func, pkg *types.Package, position token.Position) *fnFacts {
	return &fnFacts{
		obj: obj, pkg: pkg, file: position.Filename, line: position.Line,
		calls: map[*types.Func]bool{}, dynamic: map[*types.Func]bool{}, sinks: map[string]bool{},
		access: map[string]map[string]bool{}, flags: map[string]string{}, flagParams: map[int]string{},
		held: map[holder]bool{},
	}
}

// implementations resolves a module interface method to the methods of the module's types that implement its
// interface (class hierarchy analysis), memoized.
func (f *flows) implementations(method *types.Func) []*types.Func {
	if found, ok := f.implemented[method]; ok {
		return found
	}
	var found []*types.Func
	recv := method.Type().(*types.Signature).Recv().Type()
	iface, ok := recv.Underlying().(*types.Interface)
	if ok {
		for _, named := range f.named_ {
			if !f.inScope(named.Obj().Pkg()) {
				continue
			}
			for _, candidate := range []types.Type{named, types.NewPointer(named)} {
				if !types.Implements(candidate, iface) {
					continue
				}
				obj, _, _ := types.LookupFieldOrMethod(candidate, true, method.Pkg(), method.Name())
				if fn, ok := obj.(*types.Func); ok && fn.Pkg() != nil && f.program.Matched[fn.Pkg().Path()] {
					if signature := fn.Type().(*types.Signature); signature.Recv() != nil && !types.IsInterface(signature.Recv().Type()) {
						found = append(found, fn.Origin())
					}
				}
				break
			}
		}
	}
	sort.Slice(found, func(i, j int) bool { return found[i].FullName() < found[j].FullName() })
	f.implemented[method] = found
	return found
}

// concrete is what calling fn runs: the implementations of a module interface method (see implementations), or fn.
func (f *flows) concrete(fn *types.Func) []*types.Func {
	if signature := fn.Type().(*types.Signature); signature.Recv() != nil && types.IsInterface(signature.Recv().Type()) {
		return f.implementations(fn)
	}
	return []*types.Func{fn}
}

// callees are the module functions facts calls, interface calls resolved.
func (f *flows) callees(facts *fnFacts) []*types.Func {
	var out []*types.Func
	seen := map[*types.Func]bool{}
	for fn := range facts.calls {
		if !seen[fn] {
			seen[fn] = true
			out = append(out, fn)
		}
	}
	for method := range facts.dynamic {
		for _, fn := range f.implementations(method) {
			if !seen[fn] {
				seen[fn] = true
				out = append(out, fn)
			}
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].FullName() < out[j].FullName() })
	return out
}

// reach computes, for every summarized function, the sinks it reaches through any chain of calls, with Tarjan's
// strongly connected components so recursion costs nothing extra.
func (f *flows) reach() {
	index := map[*types.Func]int{}
	low := map[*types.Func]int{}
	onStack := map[*types.Func]bool{}
	var stack []*types.Func
	counter := 0
	f.reaches = map[*types.Func]map[string]bool{}
	var visit func(fn *types.Func)
	visit = func(fn *types.Func) {
		index[fn], low[fn] = counter, counter
		counter++
		stack = append(stack, fn)
		onStack[fn] = true
		facts := f.funcs[fn]
		for _, callee := range f.callees(facts) {
			if f.funcs[callee] == nil {
				continue
			}
			if _, seen := index[callee]; !seen {
				visit(callee)
				low[fn] = min(low[fn], low[callee])
			} else if onStack[callee] {
				low[fn] = min(low[fn], index[callee])
			}
		}
		if low[fn] != index[fn] {
			return
		}
		var component []*types.Func
		for {
			top := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			onStack[top] = false
			component = append(component, top)
			if top == fn {
				break
			}
		}
		reached := map[string]bool{}
		for _, member := range component {
			for key := range f.funcs[member].sinks {
				reached[key] = true
			}
			for _, callee := range f.callees(f.funcs[member]) {
				for key := range f.reaches[callee] {
					reached[key] = true
				}
			}
		}
		for _, member := range component {
			f.reaches[member] = reached
		}
	}
	for _, fn := range f.order {
		if _, seen := index[fn]; !seen {
			visit(fn)
		}
	}
}

// reachedBy is what facts (a function's or a literal's) reaches through any chain of calls.
func (f *flows) reachedBy(facts *fnFacts) map[string]bool {
	if facts.obj != nil && f.reaches[facts.obj] != nil {
		return f.reaches[facts.obj]
	}
	reached := map[string]bool{}
	for key := range facts.sinks {
		reached[key] = true
	}
	for _, callee := range f.callees(facts) {
		for key := range f.reaches[callee] {
			reached[key] = true
		}
	}
	return reached
}

func unique(values []string) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, value := range values {
		if !seen[value] {
			seen[value] = true
			out = append(out, value)
		}
	}
	sort.Strings(out)
	return out
}
