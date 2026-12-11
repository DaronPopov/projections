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
