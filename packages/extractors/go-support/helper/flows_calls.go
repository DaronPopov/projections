package main

// Call summaries: for each function the matched packages declare, which of
// their functions it calls or refers to, which interface methods it calls and
// which sinks it reaches directly. Function literals belong to the function
// that writes them (a closure is taken to run), and a function value referred
// to (a callback, a method value) counts as a call. Interface calls resolve by
// class hierarchy analysis over the module's own types.

import (
	"go/ast"
	"go/constant"
	"go/token"
	"go/types"
	"sort"
	"strconv"
)

// fnFacts summarizes one function, or an inline handler literal.
type fnFacts struct {
	obj  *types.Func // nil for a literal
	pkg  *types.Package
	file string
	line int
	// calls are the module functions it calls or refers to; dynamic the module interface methods it calls.
	calls   map[*types.Func]bool
	dynamic map[*types.Func]bool
	// sinks are what it reaches directly, by sink key, and access how: reads, writes or calls.
	sinks  map[string]bool
	access map[string]map[string]bool
	// flags are the feature flags it checks, by key, with their provider; flagParams the parameters it passes to a
	// flag check as the key, so a caller passing a constant there checks that flag.
	flags      map[string]string
	flagParams map[int]string
	// args are its calls to module functions with what each argument is: a constant or one of its own parameters.
	args []callArgs
}

// callArgs is one call to a module function and what its arguments are.
type callArgs struct {
	callee *types.Func
	args   []argument
}

// argument is a constant string (text set), or a parameter of the calling function (param at least 0), or neither.
type argument struct {
	text   string
	isText bool
	param  int
}

// sink is one place flows leave the module.
type sink struct {
	kind, system string
	clients      map[string]bool
}

func (s *sink) key() string { return s.kind + ":" + s.system }

// summarize records what body calls in facts. Strings it writes (URLs, gRPC method names) name the hosts and
// services its client calls reach.
func (f *flows) summarize(info *types.Info, body ast.Node, facts *fnFacts) {
	params := map[*types.Var]int{}
	if facts.obj != nil {
		signature := facts.obj.Type().(*types.Signature)
		for i := 0; i < signature.Params().Len(); i++ {
			params[signature.Params().At(i)] = i
		}
	}
	describe := func(arg ast.Expr) argument {
		if tv, ok := info.Types[arg]; ok && tv.Value != nil && tv.Value.Kind() == constant.String {
			return argument{text: constant.StringVal(tv.Value), isText: true, param: -1}
		}
		if ident, ok := unparen(arg).(*ast.Ident); ok {
			if v, ok := info.Uses[ident].(*types.Var); ok {
				if index, ok := params[v]; ok {
					return argument{param: index}
				}
			}
		}
		return argument{param: -1}
	}
	var calls []sinkCall
	var hosts, services []string
	text := func(value constant.Value) {
		if value == nil || value.Kind() != constant.String {
			return
		}
		s := constant.StringVal(value)
		if host := urlHost(s); host != "" {
			hosts = append(hosts, host)
		}
		if service := grpcService(s); service != "" {
			services = append(services, service)
		}
	}
	ast.Inspect(body, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.BasicLit:
			if node.Kind == token.STRING {
				if value, err := strconv.Unquote(node.Value); err == nil {
					text(constant.MakeString(value))
				}
			}
		case *ast.CallExpr:
			callee := staticCallee(info, node)
			if callee == nil || callee.Pkg() == nil {
				return true
			}
			if f.program.Matched[callee.Pkg().Path()] {
				described := callArgs{callee: callee.Origin()}
				for _, arg := range node.Args {
					described.args = append(described.args, describe(arg))
				}
				facts.args = append(facts.args, described)
			} else if provider, ok := flagCheck(callee); ok {
				for _, arg := range node.Args {
					if described := describe(arg); described.isText {
						facts.flags[described.text] = provider
						break
					} else if described.param >= 0 && isString(info.TypeOf(arg)) {
						facts.flagParams[described.param] = provider
						break
					}
				}
			}
		case *ast.Ident:
			switch obj := info.Uses[node].(type) {
			case *types.Const:
				text(obj.Val())
			case *types.Func:
				if call, ok := f.use(facts, obj); ok {
					calls = append(calls, call)
				}
			}
		}
		return true
	})
	for _, call := range calls {
		systems := []string{call.system}
		switch {
		case call.kind == sinkHTTP && call.system == outboundHTTP:
			systems = f.named(hosts, f.hosts[facts.pkg.Path()], call.system)
		case call.kind == sinkGRPC && call.system == "gRPC":
			systems = f.named(services, f.services[facts.pkg.Path()], call.system)
			for i, service := range systems {
				if service != call.system {
					systems[i] = "gRPC " + service
				}
			}
		}
		for _, system := range systems {
			key := f.sink(call.kind, system, call.client)
			facts.sinks[key] = true
			if facts.access[key] == nil {
				facts.access[key] = map[string]bool{}
			}
			facts.access[key][call.access] = true
		}
	}
}

// staticCallee is the function a call calls, statically, or nil.
func staticCallee(info *types.Info, call *ast.CallExpr) *types.Func {
	fun := unparen(call.Fun)
	switch index := fun.(type) {
	case *ast.IndexExpr:
		fun = index.X
	case *ast.IndexListExpr:
		fun = index.X
	}
	switch fun := fun.(type) {
	case *ast.Ident:
		fn, _ := info.Uses[fun].(*types.Func)
		return fn
	case *ast.SelectorExpr:
		if selection := info.Selections[fun]; selection != nil {
			fn, _ := selection.Obj().(*types.Func)
			return fn
		}
		fn, _ := info.Uses[fun.Sel].(*types.Func)
		return fn
	}
	return nil
}

func isString(t types.Type) bool {
	basic, ok := t.Underlying().(*types.Basic)
	return ok && basic.Info()&types.IsString != 0
}

// propagateFlags makes a call that passes a constant key to a module function's flag-key parameter check that flag,
// and one that passes its own parameter there pass it on, until nothing changes.
func (f *flows) propagateFlags() {
	for changed := true; changed; {
		changed = false
		for _, fn := range f.order {
			facts := f.funcs[fn]
			for _, call := range facts.args {
				callee := f.funcs[call.callee]
				if callee == nil {
					continue
				}
				for index, provider := range callee.flagParams {
					if index >= len(call.args) {
						continue
					}
					arg := call.args[index]
					if arg.isText && facts.flags[arg.text] == "" {
						facts.flags[arg.text] = provider
						changed = true
					} else if arg.param >= 0 && facts.flagParams[arg.param] == "" {
						facts.flagParams[arg.param] = provider
						changed = true
					}
				}
			}
		}
	}
}

// named is what a client call reaches: the hosts (or services) the function's own strings name, else the one its
// package's strings name, else the generic system.
func (f *flows) named(own []string, pkg map[string]bool, generic string) []string {
	if len(own) > 0 {
		return unique(own)
	}
	if len(pkg) == 1 {
		for only := range pkg {
			return []string{only}
		}
	}
	return []string{generic}
}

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
