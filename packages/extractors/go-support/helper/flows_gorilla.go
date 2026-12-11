package main

// gorilla/mux routes, built from *mux.Route values.

import "go/ast"

// gorilla handles a gorilla/mux call on a *Router or *Route, building routes from Path, PathPrefix and Methods.
func (r *routes) gorilla(call *ast.CallExpr) *gorillaBuilder {
	if found, ok := r.routes[call]; ok {
		return found
	}
	r.routes[call] = nil
	sel := unparen(call.Fun).(*ast.SelectorExpr)
	callee := r.callee(call)
	var base gorillaBuilder
	// A route held in a local: what the calls on it before this one built, as gorilla changes the route in place.
	var held *gorillaBuilder
	switch {
	case !gorillaRoute(r.info.TypeOf(sel.X)):
		base.router = r.eval(sel.X)
		if base.router == nil {
			base.router = r.f.alias()
			r.f.orphans = append(r.f.orphans, orphan{base.router, gorilla.name})
		}
	case r.routeVar(sel.X) != nil:
		if held = r.routeState(r.routeVar(sel.X)); held == nil {
			return nil
		}
		base = *held
	default:
		inner, ok := unparen(sel.X).(*ast.CallExpr)
		if !ok {
			return nil
		}
		if r.callee(inner) == nil || frameworkOf(r.callee(inner).Pkg().Path()) != gorilla {
			return nil
		}
		previous := r.gorilla(inner)
		if previous == nil {
			return nil
		}
		base = *previous
	}
	built := base
	args := call.Args
	switch callee.Name() {
	case "Path":
		if len(args) == 1 {
			built.path = r.path(args[0])
		}
	case "PathPrefix":
		if len(args) == 1 {
			built.prefix = r.path(args[0])
		}
	case "Methods":
		built.methods = r.allMethods(args)
		if built.reg != nil {
			built.reg.methods = built.methods
		}
	case "HandleFunc", "Handle", "Handler", "HandlerFunc":
		pathArg := -1
		if callee.Name() == "HandleFunc" || callee.Name() == "Handle" {
			pathArg = 0
			built.path = ""
			built.prefix = ""
			built.methods = nil
		}
		handlerIndex := pathArg + 1
		if handlerIndex >= len(args) {
			return nil
		}
		if pathArg == 0 {
			built.path = r.path(args[0])
		}
		route := joinPath(built.prefix, built.path)
		if built.path == "" && built.prefix != "" {
			route = built.prefix
		}
		sub, strip, wrappers := r.mounted(args[handlerIndex])
		if sub != nil {
			r.f.mounts = append(r.f.mounts, mount{built.router, sub, strip, wrappers, methodSet{}, ""})
		}
		methods := built.methods
		if len(methods) == 0 {
			methods = []string{methodAny}
		}
		handler, middleware := r.handler(args[handlerIndex], 0)
		file, line := r.position(call)
		reg := &registration{alias: built.router, framework: gorilla.name, methods: methods, path: route,
			handler: handler, middleware: middleware, file: file, line: line, unless: sub}
		r.f.registrations = append(r.f.registrations, reg)
		built.reg = reg
	case "Subrouter":
		child := r.f.newRouter(gorilla.name)
		child.parent = built.router
		child.parentPrefix = joinPath(built.prefix, built.path)
		// The subrouter is a matcher of the route it's made from, whose other matchers still apply.
		child.parentMethods = built.methods
		made := r.f.alias()
		made.points[child] = true
		r.calls[call] = made
	}
	if held != nil {
		*held = built
	}
	r.routes[call] = &built
	return &built
}
