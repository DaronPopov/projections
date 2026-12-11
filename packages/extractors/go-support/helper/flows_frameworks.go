package main

// Router libraries: the methods each one registers routes, middleware, groups and mounts with, and the types its routers have.

import (
	"go/types"
	"strings"
)

// framework is one router library.
type framework struct {
	name   string
	prefix string
	// routers are the type names whose values route: a registration on one of them is a route.
	routers map[string]bool
	ops     map[string]routerOp
	// chains: registrations, Use and Mount return the router they're called on, so a chained call
	// (`g.GET(...).POST(...)`) registers on it too (gin, fiber).
	chains bool
}

// handlers says which handler arguments are the handler and which are middleware.
type handlers int

const (
	// handlerOnly: one handler argument.
	handlerOnly handlers = iota
	// handlerLast: the last handler argument handles, those before are middleware (gin, fiber v2).
	handlerLast
	// handlerFirst: the first handler argument handles, those after are middleware (echo, fiber v3).
	handlerFirst
)

type opKind int

const (
	opRoute opKind = iota
	opUse
	opChild
	opMount
	opFiberUse
)

// routerOp is what a router method does.
type routerOp struct {
	kind opKind
	// method is a fixed HTTP method, ANY for every method, or "" when methodArg names it.
	method    string
	methodArg int
	pathArg   int
	// first is the first handler (or middleware) argument.
	first    int
	handlers handlers
	// fnArg is the argument a group or sub-router is passed to (chi's Route and Group, fiber's Route), or -1.
	fnArg int
	// pattern: the path is a net/http pattern, with an optional method and host.
	pattern bool
}

const methodAny = "ANY"

var httpMethods = []string{"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "CONNECT", "TRACE"}

// verbs maps each HTTP method's name, spelled as namer spells it, to a route registration.
func verbs(namer func(string) string, base routerOp) map[string]routerOp {
	ops := map[string]routerOp{}
	for _, method := range httpMethods {
		op := base
		op.method = method
		ops[namer(method)] = op
	}
	return ops
}

func titleCase(method string) string { return method[:1] + strings.ToLower(method[1:]) }

func upperCase(method string) string { return method }

func merge(maps ...map[string]routerOp) map[string]routerOp {
	out := map[string]routerOp{}
	for _, m := range maps {
		for name, op := range m {
			out[name] = op
		}
	}
	return out
}

func set(names ...string) map[string]bool {
	out := map[string]bool{}
	for _, name := range names {
		out[name] = true
	}
	return out
}

var (
	route1 = routerOp{kind: opRoute, methodArg: -1, pathArg: 0, first: 1, handlers: handlerOnly, fnArg: -1}

	netHTTP = &framework{name: "net/http", prefix: "net/http", routers: set("ServeMux"), ops: map[string]routerOp{
		"Handle":     {kind: opRoute, methodArg: -1, pathArg: 0, first: 1, fnArg: -1, pattern: true},
		"HandleFunc": {kind: opRoute, methodArg: -1, pathArg: 0, first: 1, fnArg: -1, pattern: true},
	}}
	chi = &framework{name: "chi", prefix: "github.com/go-chi/chi", routers: set("Router", "Mux"), ops: merge(
		verbs(titleCase, route1),
		map[string]routerOp{
			"Handle":     withMethod(route1, methodAny),
			"HandleFunc": withMethod(route1, methodAny),
			"Method":     {kind: opRoute, methodArg: 0, pathArg: 1, first: 2, fnArg: -1},
			"MethodFunc": {kind: opRoute, methodArg: 0, pathArg: 1, first: 2, fnArg: -1},
			"Use":        {kind: opUse, pathArg: -1, methodArg: -1, first: 0, fnArg: -1},
			"With":       {kind: opChild, pathArg: -1, methodArg: -1, first: 0, fnArg: -1},
			"Group":      {kind: opChild, pathArg: -1, methodArg: -1, first: 99, fnArg: 0},
			"Route":      {kind: opChild, pathArg: 0, methodArg: -1, first: 99, fnArg: 1},
			"Mount":      {kind: opMount, pathArg: 0, methodArg: -1, first: 1, fnArg: -1},
		})}
	gin = &framework{name: "gin", prefix: "github.com/gin-gonic/gin", routers: set("Engine", "RouterGroup", "IRouter", "IRoutes"), ops: merge(
		verbs(upperCase, routerOp{kind: opRoute, methodArg: -1, pathArg: 0, first: 1, handlers: handlerLast, fnArg: -1}),
		map[string]routerOp{
			"Any":    {kind: opRoute, method: methodAny, methodArg: -1, pathArg: 0, first: 1, handlers: handlerLast, fnArg: -1},
			"Handle": {kind: opRoute, methodArg: 0, pathArg: 1, first: 2, handlers: handlerLast, fnArg: -1},
			"Match":  {kind: opRoute, methodArg: 0, pathArg: 1, first: 2, handlers: handlerLast, fnArg: -1},
			"Group":  {kind: opChild, pathArg: 0, methodArg: -1, first: 1, fnArg: -1},
			"Use":    {kind: opUse, pathArg: -1, methodArg: -1, first: 0, fnArg: -1},
		}), chains: true}
	echo = &framework{name: "echo", prefix: "github.com/labstack/echo", routers: set("Echo", "Group"), ops: merge(
		verbs(upperCase, routerOp{kind: opRoute, methodArg: -1, pathArg: 0, first: 1, handlers: handlerFirst, fnArg: -1}),
		map[string]routerOp{
			"Any":   {kind: opRoute, method: methodAny, methodArg: -1, pathArg: 0, first: 1, handlers: handlerFirst, fnArg: -1},
			"Add":   {kind: opRoute, methodArg: 0, pathArg: 1, first: 2, handlers: handlerFirst, fnArg: -1},
			"Match": {kind: opRoute, methodArg: 0, pathArg: 1, first: 2, handlers: handlerFirst, fnArg: -1},
			"Group": {kind: opChild, pathArg: 0, methodArg: -1, first: 1, fnArg: -1},
			"Use":   {kind: opUse, pathArg: -1, methodArg: -1, first: 0, fnArg: -1},
		})}
	fiberOps = merge(
		verbs(titleCase, routerOp{kind: opRoute, methodArg: -1, pathArg: 0, first: 1, handlers: handlerLast, fnArg: -1}),
		map[string]routerOp{
			"All":   {kind: opRoute, method: methodAny, methodArg: -1, pathArg: 0, first: 1, handlers: handlerLast, fnArg: -1},
			"Add":   {kind: opRoute, methodArg: 0, pathArg: 1, first: 2, handlers: handlerLast, fnArg: -1},
			"Group": {kind: opChild, pathArg: 0, methodArg: -1, first: 1, fnArg: -1},
			"Route": {kind: opChild, pathArg: 0, methodArg: -1, first: 99, fnArg: 1},
			"Use":   {kind: opFiberUse, pathArg: -1, methodArg: -1, first: 0, fnArg: -1},
			"Mount": {kind: opMount, pathArg: 0, methodArg: -1, first: 1, fnArg: -1},
		})
	fiber = &framework{name: "fiber", prefix: "github.com/gofiber/fiber", routers: set("App", "Router", "Group"), ops: fiberOps, chains: true}
	// gorilla/mux builds routes from *mux.Route values; see gorilla below.
	gorilla = &framework{name: "gorilla/mux", prefix: "github.com/gorilla/mux", routers: set("Router"), ops: map[string]routerOp{
		"Use": {kind: opUse, pathArg: -1, methodArg: -1, first: 0, fnArg: -1},
	}}

	frameworks = []*framework{netHTTP, chi, gorilla, gin, echo, fiber}
)

func withMethod(op routerOp, method string) routerOp {
	op.method = method
	return op
}

// frameworkOf is the router library a package belongs to, any major version.
func frameworkOf(path string) *framework {
	for _, candidate := range frameworks {
		if path == candidate.prefix {
			return candidate
		}
		if rest, ok := strings.CutPrefix(path, candidate.prefix+"/v"); ok && candidate != netHTTP && isDigits(rest) {
			return candidate
		}
	}
	return nil
}

func isDigits(text string) bool {
	if text == "" {
		return false
	}
	for _, r := range text {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

// fiberV3 reports whether a fiber package is v3, whose handler comes first.
func fiberV3(path string) bool { return strings.HasSuffix(path, "/v3") }

// namedOf is a type's named type, through aliases and one pointer.
func namedOf(t types.Type) *types.Named {
	if t == nil {
		return nil
	}
	t = types.Unalias(t)
	if pointer, ok := t.(*types.Pointer); ok {
		t = types.Unalias(pointer.Elem())
	}
	named, _ := t.(*types.Named)
	return named
}

// routerType is the framework whose router t is, or nil.
func routerType(t types.Type) *framework {
	named := namedOf(t)
	if named == nil || named.Obj().Pkg() == nil {
		return nil
	}
	fw := frameworkOf(named.Obj().Pkg().Path())
	if fw == nil || !fw.routers[named.Obj().Name()] {
		return nil
	}
	return fw
}

// routerish reports whether a value of type t may hold a router: a router type, or net/http's Handler interface, which
// functions that build a router often return it as.
func routerish(t types.Type) bool {
	if routerType(t) != nil {
		return true
	}
	named, ok := types.Unalias(t).(*types.Named)
	return ok && named.Obj().Pkg() != nil && named.Obj().Pkg().Path() == "net/http" && named.Obj().Name() == "Handler"
}

// gorillaRoute reports whether t is gorilla/mux's *Route.
func gorillaRoute(t types.Type) bool {
	named := namedOf(t)
	return named != nil && named.Obj().Pkg() != nil && frameworkOf(named.Obj().Pkg().Path()) == gorilla && named.Obj().Name() == "Route"
}

// constructors make a new root router, by framework and function name.
var constructors = map[*framework]map[string]bool{
	netHTTP: set("NewServeMux"),
	chi:     set("NewRouter", "NewMux"),
	gorilla: set("NewRouter"),
	gin:     set("New", "Default"),
	echo:    set("New"),
	fiber:   set("New"),
}
