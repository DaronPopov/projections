package main

// Assignments, struct literals and the objects expressions name, for the points-to analysis.

import (
	"go/ast"
	"go/types"
)

// assign makes each router-typed left side hold what its right side does.
func (r *routes) assign(lhs, rhs []ast.Expr) {
	if len(lhs) == len(rhs) {
		for i := range lhs {
			if routerish(r.info.TypeOf(lhs[i])) || routerType(r.info.TypeOf(rhs[i])) != nil {
				flow(r.target(lhs[i]), r.eval(rhs[i]))
			}
		}
		return
	}
	// `router, err := newRouter()`: each result of a module function.
	if len(rhs) != 1 {
		return
	}
	call, ok := unparen(rhs[0]).(*ast.CallExpr)
	if !ok {
		return
	}
	callee := r.callee(call)
	if callee == nil || !r.f.program.Matched[callee.Pkg().Path()] {
		return
	}
	for i, target := range lhs {
		if routerish(r.info.TypeOf(target)) {
			flow(r.target(target), r.f.resultAlias(callee.Origin(), i))
		}
	}
}

// target is the alias an assignment's left side names.
func (r *routes) target(expr ast.Expr) *alias {
	switch expr := unparen(expr).(type) {
	case *ast.Ident:
		if v, ok := r.object(expr).(*types.Var); ok {
			return r.f.varAlias(v)
		}
	case *ast.SelectorExpr:
		if v, ok := r.selected(expr).(*types.Var); ok {
			return r.f.varAlias(v.Origin())
		}
	case *ast.StarExpr:
		return r.target(expr.X)
	}
	return nil
}

// composite makes the router-typed fields of a struct literal hold their values.
func (r *routes) composite(lit *ast.CompositeLit) {
	structure, ok := types.Unalias(r.info.TypeOf(lit)).Underlying().(*types.Struct)
	if !ok {
		return
	}
	for i, element := range lit.Elts {
		var field *types.Var
		value := element
		if pair, ok := element.(*ast.KeyValueExpr); ok {
			key, _ := pair.Key.(*ast.Ident)
			if key != nil {
				field, _ = r.info.Uses[key].(*types.Var)
			}
			value = pair.Value
		} else if i < structure.NumFields() {
			field = structure.Field(i)
		}
		if field != nil && routerish(field.Type()) {
			flow(r.f.varAlias(field.Origin()), r.eval(value))
		}
	}
}

func (r *routes) object(ident *ast.Ident) types.Object {
	if obj := r.info.Defs[ident]; obj != nil {
		return obj
	}
	return r.info.Uses[ident]
}

func (r *routes) selected(sel *ast.SelectorExpr) types.Object {
	if selection := r.info.Selections[sel]; selection != nil {
		return selection.Obj()
	}
	return r.info.Uses[sel.Sel]
}

func unparen(expr ast.Expr) ast.Expr {
	for {
		paren, ok := expr.(*ast.ParenExpr)
		if !ok {
			return expr
		}
		expr = paren.X
	}
}

// callee is the function a call calls, statically, or nil.
func (r *routes) callee(call *ast.CallExpr) *types.Func { return staticCallee(r.info, call) }
