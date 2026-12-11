package main

// The hosts and gRPC services a client call's own arguments name.

import (
	"go/ast"
	"go/constant"
	"go/types"
)

// stringNames are the URL hosts and gRPC services some code's constant strings name.
type stringNames struct{ hosts, services []string }

// clientCall is a call to a client, with what its own arguments name.
type clientCall struct {
	sinkCall
	own stringNames
}

// clientSystems are what a client call reaches: what its own arguments name, else what the calling function's strings
// name (fn), else the one its package's do (see named). A gRPC service is drawn as `gRPC <service>`.
func (f *flows) clientSystems(call clientCall, fn stringNames, pkg string) []string {
	switch {
	case call.kind == sinkHTTP && call.system == outboundHTTP && len(call.own.hosts) > 0:
		return outside(unique(call.own.hosts), call.system)
	case call.kind == sinkHTTP && call.system == outboundHTTP:
		return f.named(fn.hosts, f.hosts[pkg], call.system)
	case call.kind == sinkGRPC && call.system == "gRPC":
		own := call.own.services
		if len(own) == 0 {
			own = fn.services
		}
		systems := f.named(own, f.services[pkg], call.system)
		for i, service := range systems {
			if service != call.system {
				systems[i] = "gRPC " + service
			}
		}
		return systems
	}
	return []string{call.system}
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

// urlParams are the parameter names HTTP client libraries give a request's URL (net/http's Get, Post and NewRequest,
// resty's and retryablehttp's): only that argument names the host a call reaches, never a URL in its body or form.
var urlParams = set("url", "rawURL", "rawurl", "urlStr")

// urlArg is the argument a call passes as its callee's URL parameter, or nil.
func urlArg(info *types.Info, call *ast.CallExpr) ast.Expr {
	callee := staticCallee(info, call)
	if callee == nil {
		return nil
	}
	params := callee.Type().(*types.Signature).Params()
	for i := 0; i < params.Len() && i < len(call.Args); i++ {
		if urlParams[params.At(i).Name()] {
			return call.Args[i]
		}
	}
	return nil
}

// urlCalls are the calls taking a URL that body sets each local from (`req, err := http.NewRequest("GET", u, nil)`), so
// a call sending that local (`client.Do(req)`) names the host of its URL.
func urlCalls(info *types.Info, body ast.Node) map[*types.Var]*ast.CallExpr {
	out := map[*types.Var]*ast.CallExpr{}
	ast.Inspect(body, func(node ast.Node) bool {
		assign, ok := node.(*ast.AssignStmt)
		if !ok || len(assign.Rhs) != 1 || len(assign.Lhs) == 0 {
			return true
		}
		call, ok := unparen(assign.Rhs[0]).(*ast.CallExpr)
		if !ok || urlArg(info, call) == nil {
			return true
		}
		if ident, ok := assign.Lhs[0].(*ast.Ident); ok {
			if v, ok := info.Defs[ident].(*types.Var); ok {
				out[v] = call
			} else if v, ok := info.Uses[ident].(*types.Var); ok {
				out[v] = call
			}
		}
		return true
	})
	return out
}

// callNames are the hosts and gRPC services a call's own arguments name: the host of its URL argument, or of the URL
// a request it sends was built with; and the gRPC method any argument spells.
func callNames(info *types.Info, call *ast.CallExpr, requests map[*types.Var]*ast.CallExpr) stringNames {
	var found stringNames
	if arg := urlArg(info, call); arg != nil {
		found.hosts = argumentStrings(info, arg, urlHost)
	} else {
		for _, arg := range call.Args {
			ident, ok := unparen(arg).(*ast.Ident)
			if !ok {
				continue
			}
			if v, ok := info.Uses[ident].(*types.Var); ok && requests[v] != nil {
				found.hosts = append(found.hosts, argumentStrings(info, urlArg(info, requests[v]), urlHost)...)
			}
		}
	}
	for _, arg := range call.Args {
		found.services = append(found.services, argumentStrings(info, arg, grpcService)...)
	}
	return found
}
