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
// field holds. A module function's held result is served where it is used, not where it is built: a closure that
// serves with what a constructor returns (`h, err := newHandler(); h.ServeHTTP(w, r)`, `newHandler().ServeHTTP(w, r)`)
// or hands it on as an argument reaches it, and one that only checks the constructor's error doesn't. results are
// the locals the function sets from held results (see heldResults).
func (f *flows) heldCalls(info *types.Info, call *ast.CallExpr, results map[*types.Var][]holder) []holder {
	var out []holder
	if fun, ok := unparen(call.Fun).(*ast.SelectorExpr); ok && fun.Sel.Name == "ServeHTTP" {
		if h, ok := f.holderOf(info, fun.X); ok {
			out = append(out, h)
		}
		out = append(out, f.servedResults(info, fun.X, results)...)
	}
	if h, ok := f.holderOf(info, call.Fun); ok {
		out = append(out, h)
	}
	for _, arg := range call.Args {
		out = append(out, f.servedResults(info, arg, results)...)
	}
	return out
}

// servedResults are the held results an expression is: a local set from one, or a call returning one.
func (f *flows) servedResults(info *types.Info, expr ast.Expr, results map[*types.Var][]holder) []holder {
	switch e := unparen(expr).(type) {
	case *ast.Ident:
		if v, ok := info.Uses[e].(*types.Var); ok {
			return results[v]
		}
	case *ast.CallExpr:
		if callee := f.moduleCallee(info, e); callee != nil {
			if signature := callee.Type().(*types.Signature); signature.Results().Len() == 1 && heldResult(signature.Results().At(0).Type()) {
				return []holder{{obj: callee.Origin(), result: 0}}
			}
		}
	}
	return nil
}

// heldResults are the locals body sets from a module function's held results (`h, err := newHandler()`).
func (f *flows) heldResults(info *types.Info, body ast.Node) map[*types.Var][]holder {
	out := map[*types.Var][]holder{}
	record := func(lhs, rhs []ast.Expr) {
		for i, target := range lhs {
			ident, ok := target.(*ast.Ident)
			if !ok {
				continue
			}
			v, ok := info.Defs[ident].(*types.Var)
			if !ok {
				v, ok = info.Uses[ident].(*types.Var)
			}
			if !ok {
				continue
			}
			value, index := rhs[0], i
			if len(rhs) == len(lhs) {
				value, index = rhs[i], 0
			} else if len(rhs) != 1 {
				return
			}
			call, ok := unparen(value).(*ast.CallExpr)
			if !ok {
				continue
			}
			callee := f.moduleCallee(info, call)
			if callee == nil {
				continue
			}
			if results := callee.Type().(*types.Signature).Results(); index < results.Len() && heldResult(results.At(index).Type()) {
				out[v] = append(out[v], holder{obj: callee.Origin(), result: index})
			}
		}
	}
	ast.Inspect(body, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.AssignStmt:
			record(node.Lhs, node.Rhs)
		case *ast.ValueSpec:
			lhs := make([]ast.Expr, len(node.Names))
			for i, name := range node.Names {
				lhs[i] = name
			}
			if len(node.Values) > 0 {
				record(lhs, node.Values)
			}
		}
		return true
	})
	return out
}

// moduleCallee is the module function a call calls statically, or nil.
func (f *flows) moduleCallee(info *types.Info, call *ast.CallExpr) *types.Func {
	callee := staticCallee(info, call)
	if callee == nil || callee.Pkg() == nil || !f.program.Matched[callee.Pkg().Path()] {
		return nil
	}
	return callee
}
