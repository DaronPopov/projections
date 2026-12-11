package main

// Feature flag checks: the SDK calls that evaluate a flag, and keys passed through the module's own wrappers.

import (
	"go/ast"
	"go/types"
)

// staticCallee is the function a call calls, statically, or nil.
func staticCallee(info *types.Info, call *ast.CallExpr) *types.Func {
	fun := unparen(call.Fun)
	switch index := fun.(type) {
	case *ast.IndexExpr:
		fun = index.X
	case *ast.IndexListExpr:
		fun = index.X
	}
	switch fun := fun.(type) {
	case *ast.Ident:
		fn, _ := info.Uses[fun].(*types.Func)
		return fn
	case *ast.SelectorExpr:
		if selection := info.Selections[fun]; selection != nil {
			fn, _ := selection.Obj().(*types.Func)
			return fn
		}
		fn, _ := info.Uses[fun.Sel].(*types.Func)
		return fn
	}
	return nil
}

func isString(t types.Type) bool {
	basic, ok := t.Underlying().(*types.Basic)
	return ok && basic.Info()&types.IsString != 0
}

// propagateFlags makes a call that passes a constant key to a module function's flag-key parameter check that flag,
// and one that passes its own parameter there pass it on, until nothing changes.
func (f *flows) propagateFlags() {
	for changed := true; changed; {
		changed = false
		for _, fn := range f.order {
			facts := f.funcs[fn]
			for _, call := range facts.args {
				callee := f.funcs[call.callee]
				if callee == nil {
					continue
				}
				for index, provider := range callee.flagParams {
					if index >= len(call.args) {
						continue
					}
					arg := call.args[index]
					if arg.isText && facts.flags[arg.text] == "" {
						facts.flags[arg.text] = provider
						changed = true
					} else if arg.param >= 0 && facts.flagParams[arg.param] == "" {
						facts.flagParams[arg.param] = provider
						changed = true
					}
				}
			}
		}
	}
}
