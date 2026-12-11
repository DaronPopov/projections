package main

// gorilla/mux routes held in locals, built across statements (`route := r.Path("/items"); route.HandlerFunc(list)`).

import (
	"go/ast"
	"go/types"
)

// routeVar is the local variable a *mux.Route receiver names, or nil.
func (r *routes) routeVar(expr ast.Expr) *types.Var {
	ident, ok := unparen(expr).(*ast.Ident)
	if !ok {
		return nil
	}
	v, _ := r.object(ident).(*types.Var)
	if v == nil || v.Pkg() == nil || v.IsField() || v.Parent() == v.Pkg().Scope() {
		return nil
	}
	return v
}

// routeState is the route a local holds, as the calls on it so far have built it: it starts as what the one gorilla
// call it is assigned built, and each call on it changes it. A local assigned more than once isn't followed.
func (r *routes) routeState(v *types.Var) *gorillaBuilder {
	if state, ok := r.routeVars[v]; ok {
		return state
	}
	r.routeVars[v] = nil
	values := r.assigned[v]
	if len(values) != 1 {
		return nil
	}
	call, ok := unparen(values[0]).(*ast.CallExpr)
	if !ok {
		return nil
	}
	callee := r.callee(call)
	if callee == nil || callee.Pkg() == nil || frameworkOf(callee.Pkg().Path()) != gorilla {
		return nil
	}
	start := r.gorilla(call)
	if start == nil {
		return nil
	}
	state := *start
	r.routeVars[v] = &state
	return &state
}
