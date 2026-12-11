package main

// Handlers passed on: a module function's handler- and function-typed parameters are holders of what each call passes
// (`withAuth(check, routes.Auth, client)`), a call through a function-typed holder returns what the functions stored
// there return (`routes.ClientMCP(api)`), and a call through a local function variable calls every module function
// assigned to it (`newHandler := reports.New; h, err := newHandler(db)`).

import (
	"go/ast"
	"go/types"
)

// recordParams records the parameters of the functions a package declares, so holderOf knows them as holders.
func (f *flows) recordParams(files []*ast.File, info *types.Info) {
	for _, file := range files {
		for _, decl := range file.Decls {
			fn, ok := decl.(*ast.FuncDecl)
			if !ok {
				continue
			}
			obj, ok := info.Defs[fn.Name].(*types.Func)
			if !ok {
				continue
			}
			params := obj.Type().(*types.Signature).Params()
			for i := 0; i < params.Len(); i++ {
				f.params[params.At(i)] = true
			}
		}
	}
}

// holdArgs records what a call to a module function passes to its kept parameters. A wrapper call's one handler
// argument (`auth(listItems)`, see handlerArg) is drawn as the route's handler already, so it isn't held again; a
// variadic parameter isn't followed.
func (r *routes) holdArgs(call *ast.CallExpr) {
	callee := r.f.moduleCallee(r.info, call)
	if callee == nil {
		return
	}
	signature := callee.Origin().Type().(*types.Signature)
	wrapped := r.handlerArg(call)
	for i, arg := range call.Args {
		if i >= signature.Params().Len() || signature.Variadic() && i == signature.Params().Len()-1 {
			return
		}
		param := signature.Params().At(i)
		if arg == wrapped || !kept(param.Type()) || !r.f.params[param] {
			continue
		}
		r.hold(holder{obj: param, result: -1}, arg)
	}
}

// storedResult is the holder of what a call through a function-typed holder returns, when its one result is held.
func (r *routes) storedResult(h holder, fun ast.Expr) (holder, bool) {
	v, ok := h.obj.(*types.Var)
	if !ok {
		return holder{}, false
	}
	signature, ok := r.info.TypeOf(fun).Underlying().(*types.Signature)
	if !ok || signature.Results().Len() != 1 || !heldResult(signature.Results().At(0).Type()) {
		return holder{}, false
	}
	return holder{obj: v, result: 0}, true
}

// resultsOfStored are the values the functions stored in a function-typed holder return as their result'th result: a
// module function's, or a literal's. A literal one returns is its own closure, drawn with it as the middleware round
// the call already, so only what it returns beyond itself is kept (`mcp.Wrap` returning `&server{next}` serves with
// server's ServeHTTP). It resolves with its own copy of seen, so the holder itself, resolved as the middleware round
// the same call, isn't taken as already seen.
func (f *flows) resultsOfStored(v *types.Var, result int, seen map[holder]bool) []heldValue {
	own := map[holder]bool{}
	for h := range seen {
		own[h] = true
	}
	stored, wrapped := f.resolveHandler(handlerRef{held: []holder{{obj: v, result: -1}}}, own)
	var out []heldValue
	for _, fn := range stored.funcs {
		out = append(out, f.held[holder{obj: fn, result: result}]...)
	}
	for _, lit := range stored.lits {
		if lit.node != nil {
			out = append(out, f.held[holder{lit: lit.node, result: result}]...)
		}
	}
	for _, m := range wrapped {
		if m.fn != nil {
			out = append(out, f.held[holder{obj: m.fn, result: result}]...)
		}
	}
	for i := range out {
		out[i].handler.lits = nil
	}
	return out
}

// localFuncs are the module functions assigned to a local function variable a call calls through, or nil.
func (r *routes) localFuncs(fun ast.Expr) []*types.Func {
	ident, ok := unparen(fun).(*ast.Ident)
	if !ok {
		return nil
	}
	v, ok := r.object(ident).(*types.Var)
	if !ok {
		return nil
	}
	var out []*types.Func
	for _, value := range r.assigned[v] {
		if fn := r.f.funcValue(r.info, value); fn != nil {
			out = append(out, fn)
		}
	}
	return out
}

// funcValue is the module function an expression names as a value (`reports.New`), or nil.
func (f *flows) funcValue(info *types.Info, expr ast.Expr) *types.Func {
	var obj types.Object
	switch e := unparen(expr).(type) {
	case *ast.Ident:
		obj = info.Uses[e]
	case *ast.SelectorExpr:
		if selection := info.Selections[e]; selection != nil {
			obj = selection.Obj()
		} else {
			obj = info.Uses[e.Sel]
		}
	}
	fn, ok := obj.(*types.Func)
	if !ok || fn.Pkg() == nil || !f.program.Matched[fn.Pkg().Path()] {
		return nil
	}
	return fn.Origin()
}

// localFuncVars are the module functions each local of body is assigned as a value, for calls through it.
func (f *flows) localFuncVars(info *types.Info, body ast.Node) map[*types.Var][]*types.Func {
	out := map[*types.Var][]*types.Func{}
	record := func(lhs []*ast.Ident, rhs []ast.Expr) {
		if len(lhs) != len(rhs) {
			return
		}
		for i, ident := range lhs {
			v, ok := info.Defs[ident].(*types.Var)
			if !ok {
				v, ok = info.Uses[ident].(*types.Var)
			}
			if fn := f.funcValue(info, rhs[i]); ok && fn != nil {
				out[v] = append(out[v], fn)
			}
		}
	}
	ast.Inspect(body, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.AssignStmt:
			var lhs []*ast.Ident
			for _, target := range node.Lhs {
				ident, _ := target.(*ast.Ident)
				lhs = append(lhs, ident)
			}
			record(lhs, node.Rhs)
		case *ast.ValueSpec:
			record(node.Names, node.Values)
		}
		return true
	})
	return out
}
