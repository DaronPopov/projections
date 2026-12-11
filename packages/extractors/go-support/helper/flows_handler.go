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
			// A local holding a handler: what it is assigned.
			if values := r.assigned[obj]; len(values) > 0 {
				combined := handlerRef{}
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
		callee := r.callee(e)
		if inner := r.handlerArg(e); inner != nil && callee != nil {
			found, middleware := r.handler(inner, depth+1)
			return found, append([]mwRef{{name: displayName(callee), fn: r.moduleFunc(callee)}}, middleware...)
		}
		if callee != nil {
			if fn := r.moduleFunc(callee); fn != nil {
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

func combineHandlers(a, b handlerRef) handlerRef {
	if a.name == "" {
		return b
	}
	a.funcs = append(a.funcs, b.funcs...)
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
