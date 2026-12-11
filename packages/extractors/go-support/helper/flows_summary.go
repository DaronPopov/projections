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
	obj *types.Func // nil for a literal
	// node is the literal it summarizes, whose results are holders (see holder).
	node *ast.FuncLit
	pkg  *types.Package
	file string
	line int
	// calls are the module functions it calls or refers to; dynamic the module interface methods it calls.
	calls   map[*types.Func]bool
	dynamic map[*types.Func]bool
	// sinks are what it reaches directly, by sink key, and access how: reads, writes or calls.
	sinks  map[string]bool
	access map[string]map[string]bool
	// clients are the client libraries it reaches each sink with: a sink's card lists those of the functions the graph
	// draws, never of one no route reaches.
	clients map[string]map[string]bool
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
type sink struct{ kind, system string }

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
	requests := urlCalls(info, body)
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
	argumentNames := map[*ast.Ident]stringNames{}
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
				argumentNames[fun] = callNames(info, node, requests)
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
				if key := flagKeyParam(callee); key >= 0 && key < len(node.Args) {
					if described := describe(node.Args[key]); described.isText {
						facts.flags[described.text] = provider
					} else if described.param >= 0 {
						facts.flagParams[described.param] = provider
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
					calls = append(calls, clientCall{call, own})
				}
			}
		}
		return true
	})
	for _, call := range calls {
		systems := f.clientSystems(call, stringNames{hosts, services}, facts.pkg.Path())
		for _, system := range systems {
			key := f.sink(call.kind, system)
			facts.sinks[key] = true
			if facts.access[key] == nil {
				facts.access[key] = map[string]bool{}
				facts.clients[key] = map[string]bool{}
			}
			facts.access[key][call.access] = true
			facts.clients[key][call.client] = true
		}
	}
}
