package main

// Recording what the module stores in each holder (see flows_held.go), as each package is walked.

import (
	"go/ast"
	"go/types"
)

// hold records that h holds what value handles.
func (r *routes) hold(h holder, value ast.Expr) {
	found, middleware := r.handler(value, 0)
	r.f.held[h] = append(r.f.held[h], heldValue{found, middleware})
}

// holdComposite records the kept fields a module struct literal sets, keyed or in order.
func (r *routes) holdComposite(lit *ast.CompositeLit) {
	t := r.info.TypeOf(lit)
	if t == nil {
		return
	}
	structure, ok := t.Underlying().(*types.Struct)
	if !ok {
		return
	}
	for i, element := range lit.Elts {
		value := element
		var field *types.Var
		if pair, ok := element.(*ast.KeyValueExpr); ok {
			key, _ := pair.Key.(*ast.Ident)
			if key == nil {
				continue
			}
			field, _ = r.info.Uses[key].(*types.Var)
			value = pair.Value
		} else if i < structure.NumFields() {
			field = structure.Field(i)
		}
		if field == nil || field.Pkg() == nil || !r.f.program.Matched[field.Pkg().Path()] || !kept(field.Type()) {
			continue
		}
		r.hold(holder{obj: field.Origin(), result: -1}, value)
	}
}

// holdAssign records `x.Field = value` and `PackageVar = value`.
func (r *routes) holdAssign(lhs, rhs []ast.Expr) {
	if len(lhs) != len(rhs) {
		return
	}
	for i := range lhs {
		if h, ok := r.f.holderOf(r.info, lhs[i]); ok {
			r.hold(h, rhs[i])
		}
	}
}

// holdReturn records what the module function, or literal, being walked returns in its held results.
func (r *routes) holdReturn(results []ast.Expr) {
	var signature *types.Signature
	var at func(int) holder
	switch {
	case r.current != nil:
		signature = r.current.Type().(*types.Signature)
		at = func(i int) holder { return holder{obj: r.current, result: i} }
	case r.currentLit != nil:
		signature, _ = r.info.TypeOf(r.currentLit).(*types.Signature)
		lit := r.currentLit
		at = func(i int) holder { return holder{lit: lit, result: i} }
	}
	if signature == nil {
		return
	}
	// `return newReceiver(cfg)`: one call whose results are the function's.
	if call, ok := forwarded(results, signature.Results().Len()); ok {
		for i := 0; i < signature.Results().Len(); i++ {
			if heldResult(signature.Results().At(i).Type()) {
				r.f.held[at(i)] = append(r.f.held[at(i)], heldValue{handler: r.callResult(call, i)})
			}
		}
		return
	}
	// A bare return returns the named results as they were last set: whatever they were set to.
	if len(results) == 0 {
		for i := 0; i < signature.Results().Len(); i++ {
			named := signature.Results().At(i)
			if named.Name() == "" || !heldResult(named.Type()) {
				continue
			}
			if found, middleware, ok := r.localHandler(named, named.Name(), 0); ok {
				r.f.held[at(i)] = append(r.f.held[at(i)], heldValue{found, middleware})
			}
		}
		return
	}
	if signature.Results().Len() != len(results) {
		return
	}
	for i, result := range results {
		if heldResult(signature.Results().At(i).Type()) {
			r.hold(at(i), result)
		}
	}
}

// recordResults records a local set from one result of a module function's call (`h, err := newHandler()`), or of a
// call through a local function variable the module's functions are assigned to (`h, err := newH(db)`), so a handler
// named by the local is what that result holds.
func (r *routes) recordResults(lhs, rhs []ast.Expr) {
	if len(rhs) != 1 || len(lhs) < 2 {
		return
	}
	call, ok := unparen(rhs[0]).(*ast.CallExpr)
	if !ok {
		return
	}
	var callees []*types.Func
	if callee := r.callee(call); callee != nil && r.moduleFunc(callee) != nil {
		callees = []*types.Func{callee.Origin()}
	} else {
		callees = r.localFuncs(call.Fun)
	}
	for _, callee := range callees {
		results := callee.Type().(*types.Signature).Results()
		for i, target := range lhs {
			ident, ok := target.(*ast.Ident)
			if !ok || i >= results.Len() || !heldResult(results.At(i).Type()) {
				continue
			}
			if v, ok := r.object(ident).(*types.Var); ok {
				r.resulted[v] = append(r.resulted[v], holder{obj: callee, result: i})
			}
		}
	}
}

// servesHTTP is the module ServeHTTP method of a concrete type, if it has one.
func (r *routes) servesHTTP(t types.Type) *types.Func {
	if t == nil || types.IsInterface(t) {
		return nil
	}
	obj, _, _ := types.LookupFieldOrMethod(t, true, nil, "ServeHTTP")
	if fn, ok := obj.(*types.Func); ok {
		return r.moduleFunc(fn)
	}
	return nil
}
