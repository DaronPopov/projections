package main

// Resolving a handler expression to the module functions or literal that handle a route.

import (
	"go/ast"
	"go/types"
)

// handler resolves a handler expression to the module functions or literal that handle, and the middleware applied
// to it inline.
func (r *routes) handler(expr ast.Expr, depth int) (handlerRef, []mwRef) {
	expr = unparen(expr)
	if depth > maxWrapperDepth {
		return handlerRef{name: types.ExprString(expr)}, nil
	}
	switch e := expr.(type) {
	case *ast.FuncLit:
		return handlerRef{name: "inline", lit: r.literal(e)}, nil
	case *ast.Ident, *ast.SelectorExpr:
		var obj types.Object
		if ident, ok := e.(*ast.Ident); ok {
			obj = r.info.Uses[ident]
		} else {
			obj = r.selected(e.(*ast.SelectorExpr))
		}
		switch obj := obj.(type) {
		case *types.Func:
			if fn := r.moduleFunc(obj); fn != nil {
				return handlerRef{name: displayName(fn), funcs: []*types.Func{fn}}, nil
			}
			return handlerRef{name: displayName(obj)}, nil
		case *types.Var:
			if key := r.heldKey(e); key != nil {
				return handlerRef{name: types.ExprString(expr), held: []types.Object{key}}, nil
			}
			// A local holding a handler: what it is assigned.
			if values := r.assigned[obj]; len(values) > 0 || len(r.assignedResults[obj]) > 0 {
				combined := handlerRef{}
				if keys := r.assignedResults[obj]; len(keys) > 0 {
					combined = handlerRef{name: types.ExprString(expr), held: append([]types.Object(nil), keys...)}
				}
				var middleware []mwRef
				for _, value := range values {
					found, wrapped := r.handler(value, depth+1)
					combined = combineHandlers(combined, found)
					middleware = append(middleware, wrapped...)
				}
				return combined, middleware
			}
		}
	case *ast.CallExpr:
		if tv, ok := r.info.Types[e.Fun]; ok && tv.IsType() && len(e.Args) == 1 {
			return r.handler(e.Args[0], depth+1)
		}
		if serve := r.serveHTTP(r.info.TypeOf(e)); serve != nil {
			return handlerRef{name: displayName(serve), funcs: []*types.Func{serve}}, nil
		}
		callee := r.callee(e)
		if callee == nil {
			if key := r.heldKey(e.Fun); key != nil {
				mw := mwRef{name: types.ExprString(e.Fun), held: []types.Object{key}}
				if inner := r.handlerArg(e); inner != nil {
					found, middleware := r.handler(inner, depth+1)
					return found, append([]mwRef{mw}, middleware...)
				}
				return handlerRef{name: types.ExprString(expr), held: []types.Object{key}}, nil
			}
		}
		if inner := r.handlerArg(e); inner != nil && callee != nil {
			found, middleware := r.handler(inner, depth+1)
			return found, append([]mwRef{{name: displayName(callee), fn: r.moduleFunc(callee)}}, middleware...)
		}
		if callee != nil {
			if fn := r.moduleFunc(callee); fn != nil {
				if httpish(r.info.TypeOf(e)) {
					return handlerRef{name: displayName(fn), funcs: []*types.Func{fn}, held: []types.Object{fn}}, nil
				}
				return handlerRef{name: displayName(fn), funcs: []*types.Func{fn}}, nil
			}
			return handlerRef{name: displayName(callee)}, nil
		}
	}
	// A value of a module type that serves HTTP itself.
	if t := r.info.TypeOf(expr); t != nil {
		obj, _, _ := types.LookupFieldOrMethod(t, true, nil, "ServeHTTP")
		if fn, ok := obj.(*types.Func); ok {
			if module := r.moduleFunc(fn); module != nil {
				return handlerRef{name: displayName(module), funcs: []*types.Func{module}}, nil
			}
		}
	}
	return handlerRef{name: types.ExprString(expr)}, nil
}

// serveHTTP is the module ServeHTTP method of a concrete type, if it has one.
func (r *routes) serveHTTP(t types.Type) *types.Func {
	if t == nil || types.IsInterface(t) {
		return nil
	}
	obj, _, _ := types.LookupFieldOrMethod(t, true, nil, "ServeHTTP")
	if fn, ok := obj.(*types.Func); ok {
		return r.moduleFunc(fn)
	}
	return nil
}

func combineHandlers(a, b handlerRef) handlerRef {
	if a.name == "" {
		return b
	}
	a.funcs = append(a.funcs, b.funcs...)
	a.held = append(a.held, b.held...)
	a.lits = append(a.lits, b.lits...)
	if a.lit == nil {
		a.lit = b.lit
	}
	if b.name != a.name {
		a.name = a.name + " | " + b.name
	}
	return a
}

// literal summarizes an inline handler or middleware literal.
func (r *routes) literal(lit *ast.FuncLit) *fnFacts {
	facts := newFacts(nil, r.pkg, r.f.program.Fset.Position(lit.Pos()))
	r.f.summarize(r.info, lit.Body, facts)
	return facts
}
