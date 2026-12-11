package main

// Feature flag checks: the SDK calls that evaluate a flag, and keys passed through the module's own wrappers.

import (
	"go/ast"
	"go/types"
	"strings"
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

// flagKeyParam is the position of a flag SDK call's key: its first string parameter, as each SDK declares it
// (OpenFeature's `flag`, LaunchDarkly's `key`, Split's `featureFlagName`), never a string fallback after it; -1 for
// none. It is the rule inputs.flagChecks applies to the module's own checks (see markFlagChecks).
func flagKeyParam(fn *types.Func) int {
	params := fn.Type().(*types.Signature).Params()
	for i := 0; i < params.Len(); i++ {
		if isString(params.At(i).Type()) {
			return i
		}
	}
	return -1
}

func isString(t types.Type) bool {
	basic, ok := t.Underlying().(*types.Basic)
	return ok && basic.Info()&types.IsString != 0
}

// markFlagChecks makes each module function inputs.flagChecks names a flag check, for a module's own flag system: its
// first string parameter is the flag's key, so a caller passing a constant there is gated by that flag (through the
// module's own wrappers too, see propagateFlags), with the function as the flag's provider. A function is named as
// `flagCheckName` spells it, or by its full name.
func (f *flows) markFlagChecks() {
	named := map[string]bool{}
	for _, name := range f.flagChecks {
		named[name] = true
	}
	for _, fn := range f.order {
		if !named[flagCheckName(fn, f.program.Module)] && !named[fn.FullName()] {
			continue
		}
		params := fn.Type().(*types.Signature).Params()
		for i := 0; i < params.Len(); i++ {
			if isString(params.At(i).Type()) {
				f.funcs[fn].flagParams[i] = displayName(fn)
				break
			}
		}
	}
}

// flagCheckName is a function's name relative to its module: `internal/flags.(*Flags).Enabled` for a method with a
// pointer receiver, `internal/flags.Flags.Enabled` for one with a value receiver, and `internal/flags.Enabled` for a
// function. A function of the module's root package keeps its full import path.
func flagCheckName(fn *types.Func, module string) string {
	path := fn.Pkg().Path()
	if module != "" && strings.HasPrefix(path, module+"/") {
		path = path[len(module)+1:]
	}
	recv := fn.Type().(*types.Signature).Recv()
	if recv == nil {
		return path + "." + fn.Name()
	}
	t := recv.Type()
	pointer := ""
	if p, ok := t.(*types.Pointer); ok {
		t, pointer = p.Elem(), "*"
	}
	named := namedOf(t)
	if named == nil {
		return path + "." + fn.Name()
	}
	if pointer != "" {
		return path + ".(*" + named.Obj().Name() + ")." + fn.Name()
	}
	return path + "." + named.Obj().Name() + "." + fn.Name()
}

// propagateFlags makes a call that passes a constant key to a module function's flag-key parameter check that flag,
// and one that passes its own parameter there pass it on, until nothing changes. Route and middleware literals check
// the flags their calls name too.
func (f *flows) propagateFlags() {
	summaries := make([]*fnFacts, 0, len(f.order)+len(f.literals))
	for _, fn := range f.order {
		summaries = append(summaries, f.funcs[fn])
	}
	summaries = append(summaries, f.literals...)
	for changed := true; changed; {
		changed = false
		for _, facts := range summaries {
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
