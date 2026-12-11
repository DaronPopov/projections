package main

// The holders (see flows_held.go) a function's calls reach: what it calls through, serves or hands on.

import (
	"go/ast"
	"go/types"
)

// servedLocals are the locals a function sets from held results, and the module functions its local function
// variables are assigned (see heldResults).
type servedLocals struct {
	results map[*types.Var][]holder
	funcs   map[*types.Var][]*types.Func
}

// heldCalls are the holders a call calls through: `g.Reports.ServeHTTP(w, r)` and `g.Audit(ctx, event)` call what the
// field holds, and `next.ServeHTTP(w, r)` what callers pass the parameter. A module function's held result is served
// where it is used, not where it is built: a closure that serves with what a constructor returns
// (`h, err := newHandler(); h.ServeHTTP(w, r)`, `newHandler().ServeHTTP(w, r)`) reaches it, and one that only checks
// the constructor's error doesn't. A handler handed on as an argument (`auth(next)`) is served by what it's handed to.
func (f *flows) heldCalls(info *types.Info, call *ast.CallExpr, locals servedLocals) []holder {
	var out []holder
	if fun, ok := unparen(call.Fun).(*ast.SelectorExpr); ok && fun.Sel.Name == "ServeHTTP" {
		if h, ok := f.holderOf(info, fun.X); ok {
			out = append(out, h)
		}
		out = append(out, f.servedResults(info, fun.X, locals)...)
	}
	if h, ok := f.holderOf(info, call.Fun); ok {
		out = append(out, h)
	}
	for _, arg := range call.Args {
		out = append(out, f.servedResults(info, arg, locals)...)
		if h, ok := f.holderOf(info, arg); ok && handlerShaped(info.TypeOf(arg)) {
			out = append(out, h)
		}
	}
	return out
}

// servedResults are the held results an expression is: a local set from one, or a call returning one (through a
// module function, a local function variable or a function-typed holder).
func (f *flows) servedResults(info *types.Info, expr ast.Expr, locals servedLocals) []holder {
	switch e := unparen(expr).(type) {
	case *ast.Ident:
		if v, ok := info.Uses[e].(*types.Var); ok {
			return locals.results[v]
		}
	case *ast.CallExpr:
		var out []holder
		for _, callee := range f.moduleCallees(info, e, locals.funcs) {
			if signature := callee.Type().(*types.Signature); signature.Results().Len() == 1 && heldResult(signature.Results().At(0).Type()) {
				out = append(out, holder{obj: callee.Origin(), result: 0})
			}
		}
		if h, ok := f.holderOf(info, e.Fun); ok {
			if signature, ok := info.TypeOf(e.Fun).Underlying().(*types.Signature); ok && signature.Results().Len() == 1 && heldResult(signature.Results().At(0).Type()) {
				out = append(out, holder{obj: h.obj, result: 0})
			}
		}
		return out
	}
	return nil
}

// heldResults are the locals body sets from a module function's held results (`h, err := newHandler()`), directly or
// through a local function variable, and the module functions its local function variables are assigned.
func (f *flows) heldResults(info *types.Info, body ast.Node) servedLocals {
	locals := servedLocals{results: map[*types.Var][]holder{}, funcs: f.localFuncVars(info, body)}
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
			for _, callee := range f.moduleCallees(info, call, locals.funcs) {
				if results := callee.Type().(*types.Signature).Results(); index < results.Len() && heldResult(results.At(index).Type()) {
					locals.results[v] = append(locals.results[v], holder{obj: callee.Origin(), result: index})
				}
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
	return locals
}

// moduleCallee is the module function a call calls statically, or nil.
func (f *flows) moduleCallee(info *types.Info, call *ast.CallExpr) *types.Func {
	callee := staticCallee(info, call)
	if callee == nil || callee.Pkg() == nil || !f.program.Matched[callee.Pkg().Path()] {
		return nil
	}
	return callee
}

// moduleCallees are the module functions a call calls: statically, or every one assigned to the local function
// variable it calls through.
func (f *flows) moduleCallees(info *types.Info, call *ast.CallExpr, funcs map[*types.Var][]*types.Func) []*types.Func {
	if callee := f.moduleCallee(info, call); callee != nil {
		return []*types.Func{callee}
	}
	if ident, ok := unparen(call.Fun).(*ast.Ident); ok {
		if v, ok := info.Uses[ident].(*types.Var); ok {
			return funcs[v]
		}
	}
	return nil
}
