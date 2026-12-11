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
	// held are the holders it calls through, resolved once every package is visited (see flows_held.go).
	held map[holder]bool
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
	served := f.heldResults(info, body)
	// A client call names what its own arguments' URLs or gRPC methods name; one whose arguments name none, what the
	// function's strings name (see named).
	type clientCall struct {
		sinkCall
		hosts, services []string
	}
	var calls []clientCall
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
	// argumentNames holds, for the identifier naming each call's function, the hosts and services its arguments name.
	type names struct{ hosts, services []string }
	argumentNames := map[*ast.Ident]names{}
	ast.Inspect(body, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.BasicLit:
			if node.Kind == token.STRING {
				if value, err := strconv.Unquote(node.Value); err == nil {
					text(constant.MakeString(value))
				}
			}
		case *ast.CallExpr:
			if fun := calledIdent(node); fun != nil {
				var found names
				for _, arg := range node.Args {
					found.hosts = append(found.hosts, argumentStrings(info, arg, urlHost)...)
					found.services = append(found.services, argumentStrings(info, arg, grpcService)...)
				}
				argumentNames[fun] = found
			}
			for _, h := range f.heldCalls(info, node, served) {
				facts.held[h] = true
			}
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
					own := argumentNames[node]
					calls = append(calls, clientCall{call, own.hosts, own.services})
				}
			}
		}
		return true
	})
	for _, call := range calls {
		systems := []string{call.system}
		switch {
		case call.kind == sinkHTTP && call.system == outboundHTTP && len(call.hosts) > 0:
			systems = outside(unique(call.hosts), call.system)
		case call.kind == sinkHTTP && call.system == outboundHTTP:
			systems = f.named(hosts, f.hosts[facts.pkg.Path()], call.system)
		case call.kind == sinkGRPC && call.system == "gRPC":
			own := call.services
			if len(own) == 0 {
				own = services
			}
			systems = f.named(own, f.services[facts.pkg.Path()], call.system)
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

// calledIdent is the identifier naming the function a call calls (`Get` in `http.Get(...)`), or nil.
func calledIdent(call *ast.CallExpr) *ast.Ident {
	switch fun := unparen(call.Fun).(type) {
	case *ast.Ident:
		return fun
	case *ast.SelectorExpr:
		return fun.Sel
	}
	return nil
}

// argumentStrings are what pick finds in an argument's constant strings: the whole argument's value when it is
// constant (`base + "/items"`), else each constant within it.
func argumentStrings(info *types.Info, arg ast.Expr, pick func(string) string) []string {
	var out []string
	ast.Inspect(arg, func(node ast.Node) bool {
		expr, ok := node.(ast.Expr)
		if !ok {
			return true
		}
		if tv, ok := info.Types[expr]; ok && tv.Value != nil {
			if tv.Value.Kind() == constant.String {
				if found := pick(constant.StringVal(tv.Value)); found != "" {
					out = append(out, found)
				}
			}
			return false
		}
		_, isLiteral := expr.(*ast.FuncLit)
		return !isLiteral
	})
	return out
}
