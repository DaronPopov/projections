package main

// The holders (see flows_held.go) a function's calls reach: what it calls through, serves or hands on.

import (
	"go/ast"
	"go/types"
)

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
