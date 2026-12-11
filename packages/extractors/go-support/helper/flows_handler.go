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
		return handlerRef{name: "inline", lits: []*fnFacts{r.literal(e)}}, nil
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
			// A field or package variable: what the module stores there, once every package is visited.
			if h, ok := r.f.holderOf(r.info, e); ok {
				return handlerRef{name: types.ExprString(expr), held: []holder{h}}, nil
			}
			if found, middleware, ok := r.localHandler(obj, types.ExprString(expr), depth); ok {
				return found, middleware
			}
		}
	case *ast.CallExpr:
		if tv, ok := r.info.Types[e.Fun]; ok && tv.IsType() && len(e.Args) == 1 {
			return r.handler(e.Args[0], depth+1)
		}
		callee := r.callee(e)
		// A call through a function-typed field or package variable: a middleware round its handler argument
		// (`routes.Authenticate(inner)`), or else a handler made by what the module stores there.
		// What it returns handles too, when its result is held (`routes.ClientMCP(api)` serves what the function stored
		// there returns).
		if h, ok := r.f.holderOf(r.info, e.Fun); ok && callee == nil {
			wrapper := mwRef{name: types.ExprString(e.Fun), held: []holder{h}}
			if inner := r.handlerArg(e); inner != nil {
				found, middleware := r.handler(inner, depth+1)
				if result, ok := r.storedResult(h, e.Fun); ok {
					found.held = append(found.held, result)
				}
				return found, append([]mwRef{wrapper}, middleware...)
			}
			ref := handlerRef{name: types.ExprString(expr), held: []holder{h}}
			if result, ok := r.storedResult(h, e.Fun); ok {
				ref.held = append(ref.held, result)
			}
			return ref, nil
		}
		// A call through a local function variable handles with what the module functions assigned to it return.
		if callee == nil {
			if funcs := r.localFuncs(e.Fun); len(funcs) > 0 {
				ref := handlerRef{name: types.ExprString(expr)}
				for _, fn := range funcs {
					if results := fn.Type().(*types.Signature).Results(); results.Len() > 0 && heldResult(results.At(0).Type()) {
						ref.held = append(ref.held, holder{obj: fn, result: 0})
					}
				}
				if len(ref.held) > 0 {
					return ref, nil
				}
			}
		}
		if inner := r.handlerArg(e); inner != nil && callee != nil {
			found, middleware := r.handler(inner, depth+1)
			return found, append([]mwRef{{name: displayName(callee), fn: r.moduleFunc(callee)}}, middleware...)
		}
		// A constructor of a module type that serves HTTP itself is handled by that type's ServeHTTP.
		if serve := r.servesHTTP(r.info.TypeOf(e)); serve != nil {
			return handlerRef{name: displayName(serve), funcs: []*types.Func{serve}}, nil
		}
		if callee != nil {
			if fn := r.moduleFunc(callee); fn != nil {
				// One returning an interface handles with what it returns, once every package is visited.
				ref := handlerRef{name: displayName(fn), funcs: []*types.Func{fn}}
				if results := fn.Type().(*types.Signature).Results(); results.Len() > 0 && heldResult(results.At(0).Type()) {
					ref.held = []holder{{obj: fn, result: 0}}
				}
				return ref, nil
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
	a.lits = append(a.lits, b.lits...)
	a.held = append(a.held, b.held...)
	if b.name != a.name {
		a.name = a.name + " | " + b.name
	}
	return a
}

// literal summarizes an inline handler or middleware literal.
func (r *routes) literal(lit *ast.FuncLit) *fnFacts {
	facts := newFacts(nil, r.pkg, r.f.program.Fset.Position(lit.Pos()))
	facts.node = lit
	r.f.summarize(r.info, lit.Body, facts)
	return facts
}

// localHandler is what a local holding a handler handles with: what it is assigned, or the result of a constructor it
// was set from; ok is false when it is set from neither.
func (r *routes) localHandler(v *types.Var, name string, depth int) (handlerRef, []mwRef, bool) {
	values, results := r.assigned[v], r.resulted[v]
	if len(values) == 0 && len(results) == 0 {
		return handlerRef{}, nil, false
	}
	combined := handlerRef{}
	if len(results) > 0 {
		combined = handlerRef{name: name, held: append([]holder(nil), results...)}
	}
	var middleware []mwRef
	for _, value := range values {
		found, wrapped := r.handler(value, depth+1)
		combined = combineHandlers(combined, found)
		middleware = append(middleware, wrapped...)
	}
	return combined, middleware, true
}
