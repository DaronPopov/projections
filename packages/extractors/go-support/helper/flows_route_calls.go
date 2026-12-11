package main

// Calls that make, configure or pass routers: constructors, router methods and module functions taking routers.

import (
	"go/ast"
	"go/types"
)

func (r *routes) handle(call *ast.CallExpr) *alias {
	callee := r.callee(call)
	if callee == nil {
		return nil
	}
	path := ""
	if callee.Pkg() != nil {
		path = callee.Pkg().Path()
	}
	signature := callee.Type().(*types.Signature)
	fw := frameworkOf(path)
	var receiver ast.Expr
	if sel, ok := unparen(call.Fun).(*ast.SelectorExpr); ok && signature.Recv() != nil {
		receiver = sel.X
	}
	switch {
	case fw != nil && signature.Recv() == nil && constructors[fw][callee.Name()] && routerType(signature.Results().At(0).Type()) != nil:
		made := r.f.alias()
		made.points[r.f.newRouter(fw.name)] = true
		return made
	case fw == netHTTP && signature.Recv() == nil && (callee.Name() == "Handle" || callee.Name() == "HandleFunc"):
		r.register(call, r.f.defaultMux(), netHTTP, netHTTP.ops[callee.Name()], path)
		return nil
	case fw == gorilla && receiver != nil && (gorillaRoute(signature.Recv().Type()) || routerType(signature.Recv().Type()) == gorilla) && callee.Name() != "Use":
		r.gorilla(call)
		if callee.Name() == "Subrouter" {
			return r.calls[call]
		}
		return nil
	case fw != nil && receiver != nil && routerType(signature.Recv().Type()) != nil:
		if op, ok := fw.ops[callee.Name()]; ok {
			return r.operate(call, r.eval(receiver), fw, op, path)
		}
		return nil
	}
	r.pass(call, callee, signature)
	// An interface method's result holds what its implementations' results do, once every type is known (see settle).
	if r.f.program.Matched[path] && signature.Results().Len() > 0 && routerish(signature.Results().At(0).Type()) {
		return r.f.resultAlias(callee.Origin(), 0)
	}
	return nil
}

// pass makes the router-typed parameters of a module function hold the routers a call passes; an interface method's
// implementations are resolved once every type is known.
func (r *routes) pass(call *ast.CallExpr, callee *types.Func, signature *types.Signature) {
	if callee.Pkg() == nil || !r.f.program.Matched[callee.Pkg().Path()] {
		return
	}
	origin := callee.Origin().Type().(*types.Signature)
	for i, arg := range call.Args {
		if i >= origin.Params().Len() || (origin.Variadic() && i >= origin.Params().Len()-1) {
			break
		}
		if !routerish(origin.Params().At(i).Type()) {
			continue
		}
		value := r.eval(arg)
		if value == nil {
			continue
		}
		if signature.Recv() != nil && types.IsInterface(signature.Recv().Type()) {
			r.f.dispatched = append(r.f.dispatched, dispatch{callee.Origin(), i, value})
			continue
		}
		flow(r.f.varAlias(origin.Params().At(i)), value)
	}
}
