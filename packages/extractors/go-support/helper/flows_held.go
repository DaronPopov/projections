package main

// Handlers held for later. A module often builds its handlers in one package and registers them in another: it stores
// them in a struct field (`Routes{Hosted: gateway}`), in a package variable, or returns them from a constructor
// (`func New() http.Handler`), and the registering code names the field, the variable or the call. Each of these is a
// holder. While packages are visited, every value stored in a holder is recorded, wherever it is stored; once every
// package is visited, a route, a middleware or a function that names a holder gets every value the module stores
// there, so the order packages are visited in doesn't matter. Like the router analysis it is flow-insensitive: a holder
// holds everything the module ever stores in it.

import (
	"go/ast"
	"go/types"
)

// holder is a place the module keeps a handler or a function for later: a field of a module struct or a module package
// variable (result -1), or a result of a module function.
type holder struct {
	obj    types.Object
	result int
}

// heldValue is one value stored in a holder: what handles with it, and the middleware wrapped round it where stored.
type heldValue struct {
	handler    handlerRef
	middleware []mwRef
}

// handlerShaped reports whether a value of type t can serve requests or wrap what does: net/http's Handler or
// HandlerFunc, an interface with a ServeHTTP method (a router interface such as chi.Router is one, so routers count),
// or a function whose parameters or results include a Handler, HandlerFunc, ResponseWriter or *Request (a handler, a
// middleware, or a handler's constructor).
func handlerShaped(t types.Type) bool {
	if t == nil {
		return false
	}
	if httpType(t) {
		return true
	}
	switch under := t.Underlying().(type) {
	case *types.Interface:
		for i := 0; i < under.NumMethods(); i++ {
			if under.Method(i).Name() == "ServeHTTP" {
				return true
			}
		}
	case *types.Signature:
		for _, tuple := range []*types.Tuple{under.Params(), under.Results()} {
			for i := 0; i < tuple.Len(); i++ {
				if httpType(tuple.At(i).Type()) {
					return true
				}
			}
		}
	}
	return false
}

// httpType reports whether t is, or points to, net/http's Handler, HandlerFunc, ResponseWriter or Request.
func httpType(t types.Type) bool {
	named := namedOf(t)
	if named == nil || named.Obj().Pkg() == nil || named.Obj().Pkg().Path() != "net/http" {
		return false
	}
	switch named.Obj().Name() {
	case "Handler", "HandlerFunc", "ResponseWriter", "Request":
		return true
	}
	return false
}

// kept reports whether fields and package variables of type t are holders: handler-shaped ones, and any function, so a
// call through a function-typed field (an injected dependency) reaches what the module stores there.
func kept(t types.Type) bool {
	if _, ok := t.Underlying().(*types.Signature); ok {
		return true
	}
	return handlerShaped(t)
}

// heldResult reports whether a module function's result of type t is a holder: an interface that serves HTTP, whose
// callers can't tell statically which ServeHTTP they reach. A concrete result's ServeHTTP is called statically.
func heldResult(t types.Type) bool {
	return types.IsInterface(t) && handlerShaped(t)
}

// holderOf is the holder an expression names: a field of a module struct, or a module package variable, of a kept type.
// A local variable or a parameter is not one.
func (f *flows) holderOf(info *types.Info, expr ast.Expr) (holder, bool) {
	var obj types.Object
	switch e := unparen(expr).(type) {
	case *ast.Ident:
		obj = info.Uses[e]
		if obj == nil {
			obj = info.Defs[e]
		}
	case *ast.SelectorExpr:
		if selection := info.Selections[e]; selection != nil {
			obj = selection.Obj()
		} else {
			obj = info.Uses[e.Sel]
		}
	}
	v, ok := obj.(*types.Var)
	if !ok || v.Pkg() == nil || !f.program.Matched[v.Pkg().Path()] || !kept(v.Type()) {
		return holder{}, false
	}
	if v.IsField() || v.Parent() == v.Pkg().Scope() {
		return holder{obj: v.Origin(), result: -1}, true
	}
	return holder{}, false
}

// heldCalls are the holders a call calls through: `g.Reports.ServeHTTP(w, r)` and `g.Audit(ctx, event)` call what the
// field holds, and a call to a module function whose result is a holder reaches what it returns, as when a closure
// builds a handler to serve with (`h, err := newHandler(); h.ServeHTTP(w, r)`).
func (f *flows) heldCalls(info *types.Info, call *ast.CallExpr) []holder {
	var out []holder
	if fun, ok := unparen(call.Fun).(*ast.SelectorExpr); ok && fun.Sel.Name == "ServeHTTP" {
		if h, ok := f.holderOf(info, fun.X); ok {
			out = append(out, h)
		}
	}
	if h, ok := f.holderOf(info, call.Fun); ok {
		out = append(out, h)
	}
	if callee := staticCallee(info, call); callee != nil && callee.Pkg() != nil && f.program.Matched[callee.Pkg().Path()] {
		results := callee.Type().(*types.Signature).Results()
		for i := 0; i < results.Len(); i++ {
			if heldResult(results.At(i).Type()) {
				out = append(out, holder{obj: callee.Origin(), result: i})
			}
		}
	}
	return out
}
