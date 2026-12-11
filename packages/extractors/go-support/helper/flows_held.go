package main

// PROTOTYPE (large-module validation, not for merge as is): handlers held in struct fields, package variables and
// function results. A route whose handler is `routes.Hosted` (an http.Handler field set in another package's
// composite literal), a middleware that is a func-typed field, and a function that calls `h.next.ServeHTTP` all
// resolve, once every package is visited, to whatever handlers the module stores there.

import (
	"go/ast"
	"go/types"
	"os"
	"strings"
)

// httpish reports whether t is a handler-shaped type: an http.Handler (or implementer), http.HandlerFunc, or a
// function whose parameters or results mention net/http's Handler, ResponseWriter or *Request.
func httpish(t types.Type) bool {
	if t == nil {
		return false
	}
	if mentionsHTTP(t) {
		return true
	}
	if signature, ok := t.Underlying().(*types.Signature); ok {
		for _, tuple := range []*types.Tuple{signature.Params(), signature.Results()} {
			for i := 0; i < tuple.Len(); i++ {
				if mentionsHTTP(tuple.At(i).Type()) {
					return true
				}
			}
		}
	}
	return false
}

func mentionsHTTP(t types.Type) bool {
	if pointer, ok := t.(*types.Pointer); ok {
		t = pointer.Elem()
	}
	named, ok := types.Unalias(t).(*types.Named)
	if !ok || named.Obj().Pkg() == nil || named.Obj().Pkg().Path() != "net/http" {
		return false
	}
	switch named.Obj().Name() {
	case "Handler", "HandlerFunc", "ResponseWriter", "Request":
		return true
	}
	return false
}

// heldKey is the field or package variable an expression names, when it may hold a handler.
func (r *routes) heldKey(expr ast.Expr) types.Object {
	var obj types.Object
	switch e := unparen(expr).(type) {
	case *ast.Ident:
		obj = r.info.Uses[e]
		if obj == nil {
			obj = r.info.Defs[e]
		}
	case *ast.SelectorExpr:
		obj = r.selected(e)
	case *ast.IndexExpr:
		return r.heldKey(e.X)
	case *ast.StarExpr:
		return r.heldKey(e.X)
	}
	v, ok := obj.(*types.Var)
	if !ok || !httpish(v.Type()) {
		return nil
	}
	if v.IsField() || (v.Parent() != nil && v.Parent() == v.Pkg().Scope()) {
		return v.Origin()
	}
	return nil
}

// hold records that key may hold what value handles.
func (r *routes) hold(key types.Object, value ast.Expr) {
	if key == nil {
		return
	}
	found, middleware := r.handler(value, 0)
	for _, m := range middleware {
		// A wrapper applied where the value is stored runs before it: keep it as part of what the key holds.
		found.funcs = append(found.funcs, nonNil(m.fn)...)
		if m.lit != nil {
			found.lits = append(found.lits, m.lit)
		}
		found.held = append(found.held, m.held...)
	}
	if r.f.held == nil {
		r.f.held = map[types.Object][]handlerRef{}
	}
	r.f.held[key] = append(r.f.held[key], found)
}

func nonNil(fn *types.Func) []*types.Func {
	if fn == nil {
		return nil
	}
	return []*types.Func{fn}
}

// holdComposite records the handler-shaped fields of a struct literal.
func (r *routes) holdComposite(lit *ast.CompositeLit) {
	structure, ok := types.Unalias(r.info.TypeOf(lit)).Underlying().(*types.Struct)
	if !ok {
		return
	}
	for i, element := range lit.Elts {
		var field *types.Var
		value := element
		if pair, ok := element.(*ast.KeyValueExpr); ok {
			if key, _ := pair.Key.(*ast.Ident); key != nil {
				field, _ = r.info.Uses[key].(*types.Var)
			}
			value = pair.Value
		} else if i < structure.NumFields() {
			field = structure.Field(i)
		}
		if field != nil && httpish(field.Type()) {
			r.hold(field.Origin(), value)
		}
	}
}

// holdAssign records `x.Field = handler` and `pkgVar = handler`.
func (r *routes) holdAssign(lhs, rhs []ast.Expr) {
	if len(lhs) != len(rhs) {
		return
	}
	for i := range lhs {
		if key := r.heldKey(lhs[i]); key != nil {
			r.hold(key, rhs[i])
		}
	}
}

// holdReturn records what a module function's handler-shaped results return.
func (r *routes) holdReturn(results []ast.Expr) {
	if r.current == nil {
		return
	}
	signature := r.current.Type().(*types.Signature)
	if signature.Results().Len() != len(results) {
		return
	}
	for i, result := range results {
		if httpish(signature.Results().At(i).Type()) {
			r.hold(resultObject{r.current, i}.key(r.f), result)
		}
	}
}

// resultObject keys a function's result in held; results reuse the function object for index 0.
type resultObject struct {
	fn    *types.Func
	index int
}

func (o resultObject) key(f *flows) types.Object {
	if o.index == 0 {
		return o.fn
	}
	if f.resultKeys == nil {
		f.resultKeys = map[resultKey]types.Object{}
	}
	k := resultKey{o.fn, o.index}
	if found, ok := f.resultKeys[k]; ok {
		return found
	}
	made := types.NewVar(o.fn.Pos(), o.fn.Pkg(), o.fn.Name()+"#result", o.fn.Type())
	f.resultKeys[k] = made
	return made
}

// heldCall records, in a function's summary, a call through a handler-shaped field or package variable:
// `h.next.ServeHTTP(w, r)` or `s.authenticate(next)`.
func heldCall(info *types.Info, call *ast.CallExpr) types.Object {
	fun, ok := unparen(call.Fun).(*ast.SelectorExpr)
	if !ok {
		return nil
	}
	if fun.Sel.Name == "ServeHTTP" {
		if receiver := heldVar(info, fun.X); receiver != nil {
			return receiver
		}
	}
	return heldVar(info, fun)
}

func heldVar(info *types.Info, expr ast.Expr) types.Object {
	var obj types.Object
	switch e := unparen(expr).(type) {
	case *ast.SelectorExpr:
		if selection := info.Selections[e]; selection != nil {
			obj = selection.Obj()
		} else {
			obj = info.Uses[e.Sel]
		}
	case *ast.Ident:
		obj = info.Uses[e]
	}
	v, ok := obj.(*types.Var)
	if !ok || !httpish(v.Type()) {
		return nil
	}
	if v.IsField() || (v.Parent() != nil && v.Pkg() != nil && v.Parent() == v.Pkg().Scope()) {
		return v.Origin()
	}
	return nil
}

// expandHandler resolves a handler's held keys to the handlers stored there; a constructor whose results resolve
// is replaced by what it returns.
func (f *flows) expandHandler(ref handlerRef, seen map[types.Object]bool) handlerRef {
	out := handlerRef{name: ref.name, lit: ref.lit, lits: append([]*fnFacts(nil), ref.lits...)}
	replaced := map[*types.Func]bool{}
	for _, key := range ref.held {
		if seen[key] {
			continue
		}
		seen[key] = true
		for _, value := range f.held[key] {
			expanded := f.expandHandler(value, seen)
			out.funcs = append(out.funcs, expanded.funcs...)
			if expanded.lit != nil {
				out.lits = append(out.lits, expanded.lit)
			}
			out.lits = append(out.lits, expanded.lits...)
			if fn, ok := key.(*types.Func); ok {
				replaced[fn] = true
			}
		}
	}
	for _, fn := range ref.funcs {
		if !replaced[fn] {
			out.funcs = append(out.funcs, fn)
		}
	}
	return out
}

func (f *flows) expandMiddleware(in []mwRef) []mwRef {
	var out []mwRef
	for _, m := range in {
		if len(m.held) == 0 {
			out = append(out, m)
			continue
		}
		expanded := f.expandHandler(handlerRef{name: m.name, funcs: nonNil(m.fn), lit: m.lit, held: m.held}, map[types.Object]bool{})
		if len(expanded.funcs) == 0 && expanded.lit == nil && len(expanded.lits) == 0 {
			out = append(out, mwRef{name: m.name})
		}
		for _, fn := range expanded.funcs {
			out = append(out, mwRef{name: m.name, fn: fn})
		}
		for _, lit := range expanded.allLits() {
			out = append(out, mwRef{name: m.name, lit: lit})
		}
	}
	return out
}

func (h handlerRef) allLits() []*fnFacts {
	var out []*fnFacts
	if h.lit != nil {
		out = append(out, h.lit)
	}
	return append(out, h.lits...)
}

// resolveHeld runs once every package is visited, before reachability: registrations, middleware and function
// summaries that name a held key get what the module stores there.
func (f *flows) resolveHeld() {
	for _, reg := range f.registrations {
		reg.handler = f.expandHandler(reg.handler, map[types.Object]bool{})
		reg.middleware = f.expandMiddleware(reg.middleware)
	}
	for i := range f.uses {
		f.uses[i].middleware = f.expandMiddleware(f.uses[i].middleware)
	}
	merged := map[*fnFacts]bool{}
	var merge func(facts *fnFacts)
	merge = func(facts *fnFacts) {
		if merged[facts] {
			return
		}
		merged[facts] = true
		for key := range facts.held {
			expanded := f.expandHandler(handlerRef{held: []types.Object{key}}, map[types.Object]bool{})
			for _, fn := range expanded.funcs {
				facts.calls[fn] = true
			}
			for _, lit := range expanded.allLits() {
				merge(lit)
				for fn := range lit.calls {
					facts.calls[fn] = true
				}
				for fn := range lit.dynamic {
					facts.dynamic[fn] = true
				}
				for key := range lit.sinks {
					facts.sinks[key] = true
					if facts.access[key] == nil {
						facts.access[key] = map[string]bool{}
					}
					for kind := range lit.access[key] {
						facts.access[key][kind] = true
					}
				}
				for key, provider := range lit.flags {
					facts.flags[key] = provider
				}
			}
		}
	}
	for _, fn := range f.order {
		merge(f.funcs[fn])
	}
	for _, reg := range f.registrations {
		for _, lit := range reg.handler.allLits() {
			merge(lit)
		}
		for _, m := range reg.middleware {
			if m.lit != nil {
				merge(m.lit)
			}
		}
	}
	f.markFlagFunctions()
}

// markFlagFunctions: PROJECTIONS_PROTO_FLAG_FUNCS lists module functions (full-name suffixes, comma separated) whose
// first string parameter is a feature flag's key, for a module's own flag system.
func (f *flows) markFlagFunctions() {
	names := strings.Split(os.Getenv("PROJECTIONS_PROTO_FLAG_FUNCS"), ",")
	for _, fn := range f.order {
		full := fn.FullName()
		for _, name := range names {
			if name == "" || !strings.HasSuffix(full, name) {
				continue
			}
			params := fn.Type().(*types.Signature).Params()
			for i := 0; i < params.Len(); i++ {
				if isString(params.At(i).Type()) {
					f.funcs[fn].flagParams[i] = "in-house"
					break
				}
			}
		}
	}
}

// recordResults records `h, err := newHandler()`: h holds newHandler's first result.
func (r *routes) recordResults(lhs, rhs []ast.Expr) {
	if len(rhs) != 1 || len(lhs) < 2 {
		return
	}
	call, ok := unparen(rhs[0]).(*ast.CallExpr)
	if !ok {
		return
	}
	callee := r.callee(call)
	if callee == nil || r.moduleFunc(callee) == nil {
		return
	}
	for i, target := range lhs {
		ident, ok := target.(*ast.Ident)
		if !ok {
			continue
		}
		v, ok := r.object(ident).(*types.Var)
		if !ok || !httpish(v.Type()) {
			continue
		}
		if r.assignedResults == nil {
			r.assignedResults = map[*types.Var][]types.Object{}
		}
		r.assignedResults[v] = append(r.assignedResults[v], resultObject{callee.Origin(), i}.key(r.f))
	}
}

// folds names, for each drawn function, the functions folded into it: reached only through it, in its package.
func (f *flows) folds(drawn map[*types.Func]bool) map[*types.Func][]string {
	out := map[*types.Func][]string{}
	for fn := range drawn {
		if !drawn[fn] {
			continue
		}
		seen := map[*types.Func]bool{fn: true}
		stack := []*types.Func{fn}
		var names []string
		for len(stack) > 0 {
			current := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			facts := f.funcs[current]
			if facts == nil {
				continue
			}
			for _, callee := range f.callees(facts) {
				if seen[callee] || drawn[callee] || f.funcs[callee] == nil {
					continue
				}
				seen[callee] = true
				names = append(names, shortName(callee))
				stack = append(stack, callee)
			}
		}
		if len(names) > 0 {
			out[fn] = unique(names)
		}
	}
	return out
}
