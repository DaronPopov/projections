package main

// Router values and the aliases that hold them, for the points-to analysis route discovery runs (see flows_walk.go).

import (
	"go/ast"
	"go/types"
)

// router is one router value: a constructor's, a group's or the default ServeMux.
type router struct {
	framework  string
	links      []routerLink
	middleware []mwRef
	// parent, for a group, is the alias of the router it was made from, resolved into links once aliases settle.
	parent       *alias
	parentPrefix string
	parentMW     []mwRef
	// parentMethods are the methods the route a gorilla subrouter is made from matches, or nil for any.
	parentMethods []string
}

// routerLink mounts a router below another, at a prefix and with middleware, for the methods it admits; pattern, when
// set, is the parent's pattern, relative to the parent, that a route below must match (a mount without StripPrefix
// leaves the path as it was).
type routerLink struct {
	parent     *router
	prefix     string
	middleware []mwRef
	methods    methodSet
	pattern    string
}

// alias is a variable, field, parameter, result or expression that may hold routers.
type alias struct {
	points map[*router]bool
	flows  []*alias
}

// alias makes an alias, recorded so the analysis settles every one.
func (f *flows) alias() *alias {
	made := &alias{points: map[*router]bool{}}
	f.aliases = append(f.aliases, made)
	return made
}

// mwRef is one middleware: its name, and the module function or literal that implements it, if any. held names
// the holders whose values it is, resolved once every package is visited (see flows_held.go).
type mwRef struct {
	name string
	fn   *types.Func
	lit  *fnFacts
	held []holder
	// prefix, when set, is the path below which it runs (fiber's `app.Use("/api", audit)`): relative to its router
	// when used, and from the root once its router's mountings are known (see scoped).
	prefix string
}

// handlerRef is what handles a route: module functions, literals, or only a name (a handler from elsewhere). held
// names the holders whose values it is, resolved once every package is visited (see flows_held.go).
type handlerRef struct {
	name  string
	funcs []*types.Func
	lits  []*fnFacts
	held  []holder
}

// registration is a route recorded against an alias.
type registration struct {
	alias      *alias
	framework  string
	methods    []string
	path       string
	handler    handlerRef
	middleware []mwRef
	file       string
	line       int
	// unless is a handler value that may hold a router: when it does, the router is mounted instead of routed.
	unless *alias
}

// mount records a router mounted below the routers of an alias, at a prefix and with the middleware wrapped round it.
type mount struct {
	parent, child *alias
	prefix        string
	middleware    []mwRef
	// methods are the methods the mount is for (`outer.Handle("GET /api/", ...)`), and pattern the path the parent
	// matches there.
	methods methodSet
	pattern string
}

// use records middleware added to the routers of an alias.
type use struct {
	alias      *alias
	middleware []mwRef
}

// gorillaBuilder is a gorilla/mux *Route value: its router, path or prefix, methods, and the registration it made.
type gorillaBuilder struct {
	router  *alias
	path    string
	prefix  string
	methods []string
	reg     *registration
}

// routes walks one package's syntax for router values and registrations.
type routes struct {
	f      *flows
	pkg    *types.Package
	info   *types.Info
	calls  map[*ast.CallExpr]*alias
	routes map[*ast.CallExpr]*gorillaBuilder
	// assigned holds what each local variable is assigned, to resolve a handler held in one.
	assigned map[*types.Var][]ast.Expr
	// results is the alias for each result of the function being walked.
	results []*alias
	// current is the module function being walked, outside any literal in it: its returns are what its results hold.
	current *types.Func
	// currentLit is the literal being walked, inside current or not: its returns are what its results hold.
	currentLit *ast.FuncLit
	// resulted holds, for a local set from one result of a module function's call (`h, err := newHandler()`), the
	// results it was set from.
	resulted map[*types.Var][]holder
	// routeVars is the gorilla/mux route each local holds, as built so far (see routeState).
	routeVars map[*types.Var]*gorillaBuilder
}

func (f *flows) varAlias(v *types.Var) *alias {
	if found, ok := f.vars[v]; ok {
		return found
	}
	created := f.alias()
	f.vars[v] = created
	return created
}

func (f *flows) resultAlias(fn *types.Func, index int) *alias {
	key := resultKey{fn, index}
	if found, ok := f.results[key]; ok {
		return found
	}
	created := f.alias()
	f.results[key] = created
	return created
}

type resultKey struct {
	fn    *types.Func
	index int
}

// flow says dst may hold whatever src holds.
func flow(dst, src *alias) {
	if dst != nil && src != nil && dst != src {
		src.flows = append(src.flows, dst)
	}
}

// defaultMux is the alias of net/http's DefaultServeMux, which the package's Handle and HandleFunc register on.
func (f *flows) defaultMux() *alias {
	if f.defaultServeMux == nil {
		f.defaultServeMux = f.alias()
		f.defaultServeMux.points[f.newRouter(netHTTP.name)] = true
	}
	return f.defaultServeMux
}

func (f *flows) newRouter(framework string) *router {
	made := &router{framework: framework}
	f.routers = append(f.routers, made)
	return made
}

// dispatch is a router passed to a module interface method, resolved to its implementations' parameters.
type dispatch struct {
	method *types.Func
	index  int
	value  *alias
}

// orphan is a router value the analysis can't trace (a receiver of an unknown origin), kept as a root if nothing
// reaches it.
type orphan struct {
	alias     *alias
	framework string
}
