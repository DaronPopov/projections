package main

// gorilla/mux routes, built from *mux.Route values, and the constant paths and methods registrations name.

import (
	"go/ast"
	"go/constant"
	"go/types"
	"strings"
)

// text is a constant string expression's value.
func (r *routes) text(expr ast.Expr) (string, bool) {
	tv, ok := r.info.Types[expr]
	if !ok || tv.Value == nil || tv.Value.Kind() != constant.String {
		return "", false
	}
	return constant.StringVal(tv.Value), true
}

// path is a route path argument: its constant value, else the expression in braces.
func (r *routes) path(expr ast.Expr) string {
	if text, ok := r.text(expr); ok {
		return text
	}
	return "{" + types.ExprString(expr) + "}"
}

// methods are the HTTP methods an argument names: a constant, or a slice literal of them.
func (r *routes) methods(expr ast.Expr) []string {
	if text, ok := r.text(expr); ok {
		return []string{strings.ToUpper(text)}
	}
	if lit, ok := unparen(expr).(*ast.CompositeLit); ok {
		var out []string
		for _, element := range lit.Elts {
			if text, ok := r.text(element); ok {
				out = append(out, strings.ToUpper(text))
			}
		}
		if len(out) > 0 {
			return out
		}
	}
	return []string{"{" + types.ExprString(expr) + "}"}
}

// gorilla handles a gorilla/mux call on a *Router or *Route, building routes from Path, PathPrefix and Methods.
func (r *routes) gorilla(call *ast.CallExpr) *gorillaBuilder {
	if found, ok := r.routes[call]; ok {
		return found
	}
	r.routes[call] = nil
	sel := unparen(call.Fun).(*ast.SelectorExpr)
	callee := r.callee(call)
	var base gorillaBuilder
	if gorillaRoute(r.info.TypeOf(sel.X)) {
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
	} else {
		base.router = r.eval(sel.X)
		if base.router == nil {
			base.router = r.f.alias()
			r.f.orphans = append(r.f.orphans, orphan{base.router, gorilla.name})
		}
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
			r.f.mounts = append(r.f.mounts, mount{built.router, sub, strip, wrappers})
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
		made := r.f.alias()
		made.points[child] = true
		r.calls[call] = made
	}
	r.routes[call] = &built
	return &built
}

func (r *routes) allMethods(args []ast.Expr) []string {
	var out []string
	for _, arg := range args {
		out = append(out, r.methods(arg)...)
	}
	return out
}
