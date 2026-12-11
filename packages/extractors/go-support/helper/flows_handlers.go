package main

// Resolving what handles a route, and its middleware, to module functions or literals.

import (
	"go/ast"
	"go/types"
)

// maxWrapperDepth bounds how many wrappers (middleware applied inline, conversions) a handler is unwrapped through.
const maxWrapperDepth = 6

// handlerArg is the argument of a wrapper call that is itself a handler (`auth(listItems)`), if exactly one is.
func (r *routes) handlerArg(call *ast.CallExpr) ast.Expr {
	if tv, ok := r.info.Types[call.Fun]; ok && tv.IsType() && len(call.Args) == 1 {
		return call.Args[0]
	}
	var found ast.Expr
	for _, arg := range call.Args {
		if r.handlerish(r.info.TypeOf(arg)) {
			if found != nil {
				return nil
			}
			found = arg
		}
	}
	return found
}

// handlerish reports whether a value of type t can handle requests: a function, a type with ServeHTTP, or a router.
func (r *routes) handlerish(t types.Type) bool {
	if t == nil {
		return false
	}
	if _, ok := t.Underlying().(*types.Signature); ok {
		return true
	}
	if routerType(t) != nil {
		return true
	}
	obj, _, _ := types.LookupFieldOrMethod(t, true, nil, "ServeHTTP")
	_, ok := obj.(*types.Func)
	return ok
}

// handlerArgs splits a registration's handler arguments into the handler and route middleware, in the order a request
// meets them: the route middleware, which wraps the handler argument, then the wrappers applied inline in it.
func (r *routes) handlerArgs(args []ast.Expr, first int, style handlers) (handlerRef, []mwRef) {
	rest := args[first:]
	if len(rest) == 0 {
		return handlerRef{name: "unknown"}, nil
	}
	at := 0
	if style == handlerLast {
		at = len(rest) - 1
	}
	var middleware []mwRef
	for i, arg := range rest {
		if i != at && style != handlerOnly {
			middleware = append(middleware, r.middleware(arg))
		}
	}
	handler, wrapped := r.handler(rest[at], 0)
	return handler, append(middleware, wrapped...)
}

// middlewares resolves the middleware arguments from first on.
func (r *routes) middlewares(args []ast.Expr, first int) []mwRef {
	var out []mwRef
	for i := first; i < len(args); i++ {
		out = append(out, r.middleware(args[i]))
	}
	return out
}

// middleware names one middleware argument and finds the module function or literal behind it.
func (r *routes) middleware(expr ast.Expr) mwRef {
	expr = unparen(expr)
	switch expr := expr.(type) {
	case *ast.FuncLit:
		return mwRef{name: "inline", lit: r.literal(expr)}
	case *ast.CallExpr:
		if callee := r.callee(expr); callee != nil {
			return mwRef{name: displayName(callee), fn: r.moduleFunc(callee)}
		}
		if h, ok := r.f.holderOf(r.info, expr.Fun); ok {
			return mwRef{name: types.ExprString(expr.Fun), held: []holder{h}}
		}
	case *ast.Ident, *ast.SelectorExpr:
		var obj types.Object
		if ident, ok := expr.(*ast.Ident); ok {
			obj = r.info.Uses[ident]
		} else {
			obj = r.selected(expr.(*ast.SelectorExpr))
		}
		if fn, ok := obj.(*types.Func); ok {
			return mwRef{name: displayName(fn), fn: r.moduleFunc(fn)}
		}
		if h, ok := r.f.holderOf(r.info, expr); ok {
			return mwRef{name: types.ExprString(expr), held: []holder{h}}
		}
	}
	return mwRef{name: types.ExprString(expr)}
}

func (r *routes) moduleFunc(fn *types.Func) *types.Func {
	if fn.Pkg() != nil && r.f.program.Matched[fn.Pkg().Path()] {
		return fn.Origin()
	}
	return nil
}

// displayName names a function as code does: `pkg.Func`, or `Type.Method`.
func displayName(fn *types.Func) string {
	if name := receiverName(fn); name != "" {
		return name + "." + fn.Name()
	}
	if fn.Pkg() != nil {
		return fn.Pkg().Name() + "." + fn.Name()
	}
	return fn.Name()
}
