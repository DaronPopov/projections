package main

// A return statement that forwards one call's results (`return newReceiver(cfg)`): what handles with each of them.

import (
	"go/ast"
	"go/types"
)

// forwarded is the one call a return statement returns all n of its results from, if it does.
func forwarded(results []ast.Expr, n int) (*ast.CallExpr, bool) {
	if len(results) != 1 || n < 2 {
		return nil, false
	}
	call, ok := unparen(results[0]).(*ast.CallExpr)
	return call, ok
}

// callResult is what handles with a call's index'th result: the module ServeHTTP of its concrete type, or what the
// module functions it calls (statically, or through a local function variable) return there.
func (r *routes) callResult(call *ast.CallExpr, index int) handlerRef {
	ref := handlerRef{name: types.ExprString(call)}
	tuple, ok := r.info.TypeOf(call).(*types.Tuple)
	if !ok || index >= tuple.Len() {
		return ref
	}
	if serve := r.servesHTTP(tuple.At(index).Type()); serve != nil {
		return handlerRef{name: displayName(serve), funcs: []*types.Func{serve}}
	}
	callees := r.localFuncs(call.Fun)
	if callee := r.callee(call); callee != nil && r.moduleFunc(callee) != nil {
		callees = []*types.Func{callee.Origin()}
	}
	for _, callee := range callees {
		if results := callee.Type().(*types.Signature).Results(); index < results.Len() && heldResult(results.At(index).Type()) {
			ref.held = append(ref.held, holder{obj: callee, result: index})
		}
	}
	return ref
}
