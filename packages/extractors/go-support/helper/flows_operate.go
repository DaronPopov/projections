package main

// Router methods: registrations, middleware, groups and mounts.

import (
	"go/ast"
	"go/types"
	"strings"
)

// operate applies a router method to the routers receiver holds, and returns the alias of the router it returns.
func (r *routes) operate(call *ast.CallExpr, receiver *alias, fw *framework, op routerOp, path string) *alias {
	if receiver == nil {
		receiver = r.f.alias()
		r.f.orphans = append(r.f.orphans, orphan{receiver, fw.name})
	}
	if made := r.apply(call, receiver, fw, op, path); made != nil {
		return made
	}
	if fw.chains && op.kind != opChild {
		return receiver
	}
	return nil
}

// apply records what a router method does; a group or sub-router it makes is returned.
func (r *routes) apply(call *ast.CallExpr, receiver *alias, fw *framework, op routerOp, path string) *alias {
	switch op.kind {
	case opRoute:
		r.register(call, receiver, fw, op, path)
	case opUse:
		r.f.uses = append(r.f.uses, use{receiver, r.middlewares(call.Args, op.first)})
	case opFiberUse:
		// A prefix, or a slice of them, then middleware and apps: each applies below every prefix (the root without one).
		prefixes := []string{""}
		var middleware []ast.Expr
		for _, arg := range call.Args {
			if found, ok := r.prefixes(arg); ok {
				prefixes = found
			} else if sub := r.eval(arg); sub != nil {
				for _, prefix := range prefixes {
					r.f.mounts = append(r.f.mounts, mount{receiver, sub, prefix, nil, nil})
				}
			} else {
				middleware = append(middleware, arg)
			}
		}
		if len(middleware) > 0 {
			var scoped []mwRef
			for _, prefix := range prefixes {
				for _, m := range r.middlewares(middleware, 0) {
					m.prefix = prefix
					scoped = append(scoped, m)
				}
			}
			r.f.uses = append(r.f.uses, use{receiver, scoped})
		}
	case opChild:
		child := r.f.newRouter(fw.name)
		child.parent = receiver
		if op.pathArg >= 0 && op.pathArg < len(call.Args) {
			child.parentPrefix = r.path(call.Args[op.pathArg])
		}
		child.parentMW = r.middlewares(call.Args, op.first)
		made := r.f.alias()
		made.points[child] = true
		if op.fnArg >= 0 && op.fnArg < len(call.Args) {
			r.groupFunction(call.Args[op.fnArg], made)
		}
		return made
	case opMount:
		if op.pathArg >= len(call.Args) || op.first >= len(call.Args) {
			return nil
		}
		prefix := r.path(call.Args[op.pathArg])
		sub, _, wrappers := r.mounted(call.Args[op.first])
		if sub != nil {
			r.f.mounts = append(r.f.mounts, mount{receiver, sub, prefix, wrappers, nil})
		}
		// A handler mounted at a prefix answers everything below it, unless it is a router, whose routes are drawn.
		file, line := r.position(call)
		handler, middleware := r.handlerArgs(call.Args, op.first, handlerOnly)
		r.f.registrations = append(r.f.registrations, &registration{
			alias: receiver, framework: fw.name, methods: []string{methodAny}, path: joinPath(prefix, "/*"),
			handler: handler, middleware: middleware, file: file, line: line, unless: sub,
		})
	}
	return nil
}

// prefixes are the paths a fiber Use argument names: a constant string, or a slice literal of them.
func (r *routes) prefixes(arg ast.Expr) ([]string, bool) {
	if text, ok := r.text(arg); ok {
		return []string{text}, true
	}
	lit, ok := unparen(arg).(*ast.CompositeLit)
	if !ok {
		return nil, false
	}
	if slice, ok := r.info.TypeOf(lit).Underlying().(*types.Slice); !ok || !isString(slice.Elem()) {
		return nil, false
	}
	var out []string
	for _, element := range lit.Elts {
		out = append(out, r.path(element))
	}
	return out, len(out) > 0
}

// groupFunction passes the group made to the function a group is configured in: a literal's or a module function's
// first parameter.
func (r *routes) groupFunction(arg ast.Expr, made *alias) {
	switch fn := unparen(arg).(type) {
	case *ast.FuncLit:
		if signature, ok := r.info.TypeOf(fn).(*types.Signature); ok && signature.Params().Len() > 0 {
			flow(r.f.varAlias(signature.Params().At(0)), made)
		}
	case *ast.Ident, *ast.SelectorExpr:
		var obj types.Object
		if ident, ok := fn.(*ast.Ident); ok {
			obj = r.info.Uses[ident]
		} else {
			obj = r.selected(fn.(*ast.SelectorExpr))
		}
		if callee, ok := obj.(*types.Func); ok && callee.Pkg() != nil && r.f.program.Matched[callee.Pkg().Path()] {
			if signature := callee.Origin().Type().(*types.Signature); signature.Params().Len() > 0 {
				flow(r.f.varAlias(signature.Params().At(0)), made)
			}
		}
	}
}

// register records a route registration: its methods, path, handler and middleware.
func (r *routes) register(call *ast.CallExpr, receiver *alias, fw *framework, op routerOp, path string) {
	if op.pathArg >= len(call.Args) || op.first >= len(call.Args) {
		return
	}
	methods := []string{op.method}
	if op.methodArg >= 0 {
		methods = r.methods(call.Args[op.methodArg])
	}
	route := r.path(call.Args[op.pathArg])
	if op.pattern {
		var method string
		method, route = splitPattern(route)
		methods = []string{method}
	}
	style := op.handlers
	if fw == fiber && fiberV3(path) {
		style = handlerFirst
	}
	// A router passed as the handler is mounted, not routed: its routes keep their own paths, below any prefix
	// http.StripPrefix removes, for the methods the registration names.
	var sub *alias
	if op.first < len(call.Args) && style == handlerOnly {
		var strip string
		var wrappers []mwRef
		if sub, strip, wrappers = r.mounted(call.Args[op.first]); sub != nil {
			var only []string
			if methods[0] != methodAny {
				only = methods
			}
			r.f.mounts = append(r.f.mounts, mount{receiver, sub, strip, wrappers, only})
		}
	}
	handler, middleware := r.handlerArgs(call.Args, op.first, style)
	file, line := r.position(call)
	r.f.registrations = append(r.f.registrations, &registration{
		alias: receiver, framework: fw.name, methods: methods, path: route,
		handler: handler, middleware: middleware, file: file, line: line, unless: sub,
	})
}

// splitPattern splits a net/http pattern into its method (ANY without one) and the rest.
func splitPattern(pattern string) (string, string) {
	if method, rest, ok := strings.Cut(pattern, " "); ok && method != "" && strings.ToUpper(method) == method && !strings.Contains(method, "/") {
		return method, strings.TrimLeft(rest, " \t")
	}
	return methodAny, pattern
}

// joinPath joins a prefix and a path as routers do: `/api` and `/items` is `/api/items`, and `/api` and `/` is `/api`.
func joinPath(prefix, path string) string {
	switch {
	case prefix == "":
		return path
	case path == "" || path == "/":
		return prefix
	}
	return strings.TrimRight(prefix, "/") + "/" + strings.TrimLeft(path, "/")
}
