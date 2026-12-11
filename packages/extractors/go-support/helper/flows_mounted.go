package main

// Routers mounted below others: through http.StripPrefix and the middleware wrapped round them.

import (
	"go/ast"
	"go/types"
)

// mounted is the router a handler argument holds, through wrappers, the prefix http.StripPrefix removes, and the
// middleware wrapped round it, outermost first. A call that takes a handler and returns a handler that isn't a router
// type (`auth(http.StripPrefix("/api", sub))`) wraps what it is passed; StripPrefix rewrites the path, and a conversion
// changes nothing.
func (r *routes) mounted(expr ast.Expr) (*alias, string, []mwRef) {
	strip := ""
	var wrappers []mwRef
	for depth := 0; depth < maxWrapperDepth; depth++ {
		call, isCall := unparen(expr).(*ast.CallExpr)
		if isCall {
			if tv, ok := r.info.Types[call.Fun]; ok && tv.IsType() && len(call.Args) == 1 {
				expr = call.Args[0]
				continue
			}
			callee := r.callee(call)
			if callee != nil && callee.Pkg() != nil && callee.Pkg().Path() == "net/http" && callee.Name() == "StripPrefix" && len(call.Args) == 2 {
				if text, ok := r.text(call.Args[0]); ok {
					strip = joinPath(text, strip)
				}
				expr = call.Args[1]
				continue
			}
			if inner := r.handlerArg(call); inner != nil && routerType(r.info.TypeOf(call)) == nil {
				wrappers = append(wrappers, r.wrapper(call, callee))
				expr = inner
				continue
			}
		}
		if sub := r.eval(expr); sub != nil {
			return sub, strip, wrappers
		}
		return nil, "", nil
	}
	return nil, "", nil
}

// wrapper names a call that wraps a handler, as middleware: a function, or what a function-typed holder holds.
func (r *routes) wrapper(call *ast.CallExpr, callee *types.Func) mwRef {
	if callee != nil {
		return mwRef{name: displayName(callee), fn: r.moduleFunc(callee)}
	}
	if h, ok := r.f.holderOf(r.info, call.Fun); ok {
		return mwRef{name: types.ExprString(call.Fun), held: []holder{h}}
	}
	return mwRef{name: types.ExprString(call.Fun)}
}
