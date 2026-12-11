package main

// Evaluating router expressions and the calls that make, configure or pass routers.

import (
	"go/ast"
	"go/token"
	"go/types"
)

// eval is the alias of a router-valued expression, or nil.
func (r *routes) eval(expr ast.Expr) *alias {
	switch expr := unparen(expr).(type) {
	case *ast.Ident:
		if v, ok := r.object(expr).(*types.Var); ok && routerish(v.Type()) {
			return r.f.varAlias(v)
		}
	case *ast.SelectorExpr:
		if v, ok := r.selected(expr).(*types.Var); ok {
			if v.Pkg() != nil && v.Pkg().Path() == "net/http" && v.Name() == "DefaultServeMux" {
				return r.f.defaultMux()
			}
			if routerish(v.Type()) {
				return r.f.varAlias(v.Origin())
			}
		}
	case *ast.StarExpr:
		return r.eval(expr.X)
	case *ast.UnaryExpr:
		if expr.Op == token.AND {
			return r.eval(expr.X)
		}
	case *ast.CallExpr:
		return r.call(expr)
	}
	return nil
}

// call handles one call: a constructor, a registration, middleware, a group or mount, or a call passing routers to
// a module function; it returns the alias of what the call returns, if a router. Each call is handled once.
func (r *routes) call(call *ast.CallExpr) *alias {
	if found, ok := r.calls[call]; ok {
		return found
	}
	r.calls[call] = nil
	result := r.handle(call)
	r.calls[call] = result
	return result
}
