package main

// Route discovery. Routers are values: one made by a constructor
// (http.NewServeMux, chi.NewRouter, mux.NewRouter, gin.New, echo.New,
// fiber.New), a group or sub-router made from another (a prefix and
// middleware), or the default ServeMux. Variables, fields, parameters and
// results that hold routers are aliases; a flow-insensitive points-to analysis
// over assignments, returns and calls says which routers each one may hold,
// so a route registered in `func routes(r chi.Router)` gets the prefix of
// every router passed there. Registrations, middleware and mounts are recorded
// against aliases and resolved once the analysis settles. A router nothing
// reaches is a root of its own, so no route is lost for want of a prefix.

import (
	"go/ast"
	"go/constant"
	"go/token"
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
		})}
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
	fiber = &framework{name: "fiber", prefix: "github.com/gofiber/fiber", routers: set("App", "Router", "Group"), ops: fiberOps}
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

// router is one router value: a constructor's, a group's or the default ServeMux.
type router struct {
	framework  string
	links      []routerLink
	middleware []mwRef
	// parent, for a group, is the alias of the router it was made from, resolved into links once aliases settle.
	parent       *alias
	parentPrefix string
	parentMW     []mwRef
}

// routerLink mounts a router below another, at a prefix and with middleware.
type routerLink struct {
	parent     *router
	prefix     string
	middleware []mwRef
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

// mwRef is one middleware: its name, and the module function or literal that implements it, if any.
type mwRef struct {
	name string
	fn   *types.Func
	lit  *fnFacts
}

// handlerRef is what handles a route: module functions, a literal, or only a name (a handler from elsewhere).
type handlerRef struct {
	name  string
	funcs []*types.Func
	lit   *fnFacts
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

// mount records a router mounted below the routers of an alias.
type mount struct {
	parent, child *alias
	prefix        string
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

func (r *routes) position(node ast.Node) (string, int) {
	position := r.f.program.Fset.Position(node.Pos())
	return position.Filename, position.Line
}

// walkPackage records the routers, registrations and assignments of one package.
func (r *routes) walkPackage(files []*ast.File) {
	for _, file := range files {
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.AssignStmt:
				for i, lhs := range node.Lhs {
					if ident, ok := lhs.(*ast.Ident); ok && i < len(node.Rhs) && len(node.Lhs) == len(node.Rhs) {
						if v, ok := r.object(ident).(*types.Var); ok {
							r.assigned[v] = append(r.assigned[v], node.Rhs[i])
						}
					}
				}
			case *ast.ValueSpec:
				for i, name := range node.Names {
					if v, ok := r.info.Defs[name].(*types.Var); ok && i < len(node.Values) && len(node.Names) == len(node.Values) {
						r.assigned[v] = append(r.assigned[v], node.Values[i])
					}
				}
			}
			return true
		})
	}
	for _, file := range files {
		for _, decl := range file.Decls {
			switch decl := decl.(type) {
			case *ast.FuncDecl:
				fn, _ := r.info.Defs[decl.Name].(*types.Func)
				if decl.Body == nil || fn == nil {
					continue
				}
				r.function(fn.Type().(*types.Signature), decl.Body, func(i int) *alias { return r.f.resultAlias(fn, i) })
			case *ast.GenDecl:
				r.results = nil
				ast.Inspect(decl, r.visit)
			}
		}
	}
}

// function walks a function's body with its results' aliases; a named result flows to its result.
func (r *routes) function(signature *types.Signature, body *ast.BlockStmt, result func(int) *alias) {
	saved := r.results
	r.results = nil
	for i := 0; i < signature.Results().Len(); i++ {
		if !routerish(signature.Results().At(i).Type()) {
			r.results = append(r.results, nil)
			continue
		}
		out := result(i)
		r.results = append(r.results, out)
		if named := signature.Results().At(i); named.Name() != "" {
			flow(out, r.f.varAlias(named))
		}
	}
	ast.Inspect(body, r.visit)
	r.results = saved
}

func (r *routes) visit(node ast.Node) bool {
	switch node := node.(type) {
	case *ast.FuncLit:
		signature, ok := r.info.TypeOf(node).(*types.Signature)
		if ok {
			literal := map[int]*alias{}
			r.function(signature, node.Body, func(i int) *alias {
				if literal[i] == nil {
					literal[i] = r.f.alias()
				}
				return literal[i]
			})
		}
		return false
	case *ast.AssignStmt:
		r.assign(node.Lhs, node.Rhs)
	case *ast.ValueSpec:
		lhs := make([]ast.Expr, len(node.Names))
		for i, name := range node.Names {
			lhs[i] = name
		}
		r.assign(lhs, node.Values)
	case *ast.ReturnStmt:
		if len(node.Results) == len(r.results) {
			for i, result := range node.Results {
				flow(r.results[i], r.eval(result))
			}
		}
	case *ast.CompositeLit:
		r.composite(node)
	case *ast.CallExpr:
		r.call(node)
	}
	return true
}

// assign makes each router-typed left side hold what its right side does.
func (r *routes) assign(lhs, rhs []ast.Expr) {
	if len(lhs) == len(rhs) {
		for i := range lhs {
			if routerish(r.info.TypeOf(lhs[i])) || routerType(r.info.TypeOf(rhs[i])) != nil {
				flow(r.target(lhs[i]), r.eval(rhs[i]))
			}
		}
		return
	}
	// `router, err := newRouter()`: each result of a module function.
	if len(rhs) != 1 {
		return
	}
	call, ok := unparen(rhs[0]).(*ast.CallExpr)
	if !ok {
		return
	}
	callee := r.callee(call)
	if callee == nil || !r.f.program.Matched[callee.Pkg().Path()] {
		return
	}
	for i, target := range lhs {
		if routerish(r.info.TypeOf(target)) {
			flow(r.target(target), r.f.resultAlias(callee.Origin(), i))
		}
	}
}

// target is the alias an assignment's left side names.
func (r *routes) target(expr ast.Expr) *alias {
	switch expr := unparen(expr).(type) {
	case *ast.Ident:
		if v, ok := r.object(expr).(*types.Var); ok {
			return r.f.varAlias(v)
		}
	case *ast.SelectorExpr:
		if v, ok := r.selected(expr).(*types.Var); ok {
			return r.f.varAlias(v.Origin())
		}
	case *ast.StarExpr:
		return r.target(expr.X)
	}
	return nil
}

// composite makes the router-typed fields of a struct literal hold their values.
func (r *routes) composite(lit *ast.CompositeLit) {
	structure, ok := types.Unalias(r.info.TypeOf(lit)).Underlying().(*types.Struct)
	if !ok {
		return
	}
	for i, element := range lit.Elts {
		var field *types.Var
		value := element
		if pair, ok := element.(*ast.KeyValueExpr); ok {
			key, _ := pair.Key.(*ast.Ident)
			if key != nil {
				field, _ = r.info.Uses[key].(*types.Var)
			}
			value = pair.Value
		} else if i < structure.NumFields() {
			field = structure.Field(i)
		}
		if field != nil && routerish(field.Type()) {
			flow(r.f.varAlias(field.Origin()), r.eval(value))
		}
	}
}

func (r *routes) object(ident *ast.Ident) types.Object {
	if obj := r.info.Defs[ident]; obj != nil {
		return obj
	}
	return r.info.Uses[ident]
}

func (r *routes) selected(sel *ast.SelectorExpr) types.Object {
	if selection := r.info.Selections[sel]; selection != nil {
		return selection.Obj()
	}
	return r.info.Uses[sel.Sel]
}

func unparen(expr ast.Expr) ast.Expr {
	for {
		paren, ok := expr.(*ast.ParenExpr)
		if !ok {
			return expr
		}
		expr = paren.X
	}
}

// callee is the function a call calls, statically, or nil.
func (r *routes) callee(call *ast.CallExpr) *types.Func {
	fun := unparen(call.Fun)
	switch index := fun.(type) {
	case *ast.IndexExpr:
		fun = index.X
	case *ast.IndexListExpr:
		fun = index.X
	}
	switch fun := fun.(type) {
	case *ast.Ident:
		fn, _ := r.info.Uses[fun].(*types.Func)
		return fn
	case *ast.SelectorExpr:
		fn, _ := r.selected(fun).(*types.Func)
		return fn
	}
	return nil
}

// eval is the alias of a router-valued expression, or nil.
func (r *routes) eval(expr ast.Expr) *alias {
	switch expr := unparen(expr).(type) {
	case *ast.Ident:
		if v, ok := r.object(expr).(*types.Var); ok && routerish(v.Type()) {
			return r.f.varAlias(v)
		}
	case *ast.SelectorExpr:
		if v, ok := r.selected(expr).(*types.Var); ok {
			if v.Pkg() != nil && v.Pkg().Path() == "net/http" && v.Name() == "DefaultServeMux" {
				return r.f.defaultMux()
			}
			if routerish(v.Type()) {
				return r.f.varAlias(v.Origin())
			}
		}
	case *ast.StarExpr:
		return r.eval(expr.X)
	case *ast.UnaryExpr:
		if expr.Op == token.AND {
			return r.eval(expr.X)
		}
	case *ast.CallExpr:
		return r.call(expr)
	}
	return nil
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

// call handles one call: a constructor, a registration, middleware, a group or mount, or a call passing routers to
// a module function; it returns the alias of what the call returns, if a router. Each call is handled once.
func (r *routes) call(call *ast.CallExpr) *alias {
	if found, ok := r.calls[call]; ok {
		return found
	}
	r.calls[call] = nil
	result := r.handle(call)
	r.calls[call] = result
	return result
}

func (r *routes) handle(call *ast.CallExpr) *alias {
	callee := r.callee(call)
	if callee == nil {
		return nil
	}
	path := ""
	if callee.Pkg() != nil {
		path = callee.Pkg().Path()
	}
	signature := callee.Type().(*types.Signature)
	fw := frameworkOf(path)
	var receiver ast.Expr
	if sel, ok := unparen(call.Fun).(*ast.SelectorExpr); ok && signature.Recv() != nil {
		receiver = sel.X
	}
	switch {
	case fw != nil && signature.Recv() == nil && constructors[fw][callee.Name()] && routerType(signature.Results().At(0).Type()) != nil:
		made := r.f.alias()
		made.points[r.f.newRouter(fw.name)] = true
		return made
	case fw == netHTTP && signature.Recv() == nil && (callee.Name() == "Handle" || callee.Name() == "HandleFunc"):
		r.register(call, r.f.defaultMux(), netHTTP, netHTTP.ops[callee.Name()], path)
		return nil
	case fw == gorilla && receiver != nil && (gorillaRoute(signature.Recv().Type()) || routerType(signature.Recv().Type()) == gorilla) && callee.Name() != "Use":
		r.gorilla(call)
		if callee.Name() == "Subrouter" {
			return r.calls[call]
		}
		return nil
	case fw != nil && receiver != nil && routerType(signature.Recv().Type()) != nil:
		if op, ok := fw.ops[callee.Name()]; ok {
			return r.operate(call, r.eval(receiver), fw, op, path)
		}
		return nil
	}
	r.pass(call, callee, signature)
	if r.f.program.Matched[path] && signature.Results().Len() > 0 && routerish(signature.Results().At(0).Type()) {
		if signature.Recv() != nil && types.IsInterface(signature.Recv().Type()) {
			return nil
		}
		return r.f.resultAlias(callee.Origin(), 0)
	}
	return nil
}

// pass makes the router-typed parameters of a module function hold the routers a call passes; an interface method's
// implementations are resolved once every type is known.
func (r *routes) pass(call *ast.CallExpr, callee *types.Func, signature *types.Signature) {
	if callee.Pkg() == nil || !r.f.program.Matched[callee.Pkg().Path()] {
		return
	}
	origin := callee.Origin().Type().(*types.Signature)
	for i, arg := range call.Args {
		if i >= origin.Params().Len() || (origin.Variadic() && i >= origin.Params().Len()-1) {
			break
		}
		if !routerish(origin.Params().At(i).Type()) {
			continue
		}
		value := r.eval(arg)
		if value == nil {
			continue
		}
		if signature.Recv() != nil && types.IsInterface(signature.Recv().Type()) {
			r.f.dispatched = append(r.f.dispatched, dispatch{callee.Origin(), i, value})
			continue
		}
		flow(r.f.varAlias(origin.Params().At(i)), value)
	}
}

// dispatch is a router passed to a module interface method, resolved to its implementations' parameters.
type dispatch struct {
	method *types.Func
	index  int
	value  *alias
}

// operate applies a router method to the routers receiver holds.
func (r *routes) operate(call *ast.CallExpr, receiver *alias, fw *framework, op routerOp, path string) *alias {
	if receiver == nil {
		receiver = r.f.alias()
		r.f.orphans = append(r.f.orphans, orphan{receiver, fw.name})
	}
	switch op.kind {
	case opRoute:
		r.register(call, receiver, fw, op, path)
	case opUse:
		r.f.uses = append(r.f.uses, use{receiver, r.middlewares(call.Args, op.first)})
	case opFiberUse:
		var prefix string
		var middleware []ast.Expr
		for _, arg := range call.Args {
			if text, ok := r.text(arg); ok {
				prefix = text
			} else if sub := r.eval(arg); sub != nil {
				r.f.mounts = append(r.f.mounts, mount{receiver, sub, prefix})
			} else {
				middleware = append(middleware, arg)
			}
		}
		if len(middleware) > 0 {
			// Middleware for a prefix applies below it; it's drawn on the router as a whole.
			r.f.uses = append(r.f.uses, use{receiver, r.middlewares(middleware, 0)})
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
		sub, _ := r.mounted(call.Args[op.first])
		if sub != nil {
			r.f.mounts = append(r.f.mounts, mount{receiver, sub, prefix})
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
	// http.StripPrefix removes.
	var sub *alias
	if op.first < len(call.Args) && style == handlerOnly {
		var strip string
		if sub, strip = r.mounted(call.Args[op.first]); sub != nil {
			r.f.mounts = append(r.f.mounts, mount{receiver, sub, strip})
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

// mounted is the router a handler argument holds, through wrappers, and the prefix http.StripPrefix removes.
func (r *routes) mounted(expr ast.Expr) (*alias, string) {
	strip := ""
	for depth := 0; depth < maxWrapperDepth; depth++ {
		if sub := r.eval(expr); sub != nil {
			return sub, strip
		}
		call, ok := unparen(expr).(*ast.CallExpr)
		if !ok {
			return nil, ""
		}
		callee := r.callee(call)
		if callee != nil && callee.Pkg() != nil && callee.Pkg().Path() == "net/http" && callee.Name() == "StripPrefix" && len(call.Args) == 2 {
			if text, ok := r.text(call.Args[0]); ok {
				strip = joinPath(text, strip)
			}
			expr = call.Args[1]
			continue
		}
		inner := r.handlerArg(call)
		if inner == nil {
			return nil, ""
		}
		expr = inner
	}
	return nil, ""
}

// maxWrapperDepth bounds how many wrappers (middleware applied inline, conversions) a handler is unwrapped through.
const maxWrapperDepth = 6

// handlerArg is the argument of a wrapper call that is itself a handler (`auth(listItems)`), if exactly one is.
func (r *routes) handlerArg(call *ast.CallExpr) ast.Expr {
	if tv, ok := r.info.Types[call.Fun]; ok && tv.IsType() && len(call.Args) == 1 {
		return call.Args[0]
	}
	var found ast.Expr
	for _, arg := range call.Args {
		if r.handlerish(r.info.TypeOf(arg)) {
			if found != nil {
				return nil
			}
			found = arg
		}
	}
	return found
}

// handlerish reports whether a value of type t can handle requests: a function, a type with ServeHTTP, or a router.
func (r *routes) handlerish(t types.Type) bool {
	if t == nil {
		return false
	}
	if _, ok := t.Underlying().(*types.Signature); ok {
		return true
	}
	if routerType(t) != nil {
		return true
	}
	obj, _, _ := types.LookupFieldOrMethod(t, true, nil, "ServeHTTP")
	_, ok := obj.(*types.Func)
	return ok
}

// handlerArgs splits a registration's handler arguments into the handler and route middleware.
func (r *routes) handlerArgs(args []ast.Expr, first int, style handlers) (handlerRef, []mwRef) {
	rest := args[first:]
	if len(rest) == 0 {
		return handlerRef{name: "unknown"}, nil
	}
	at := 0
	if style == handlerLast {
		at = len(rest) - 1
	}
	var middleware []mwRef
	for i, arg := range rest {
		if i != at && style != handlerOnly {
			middleware = append(middleware, r.middleware(arg))
		}
	}
	handler, wrapped := r.handler(rest[at], 0)
	return handler, append(wrapped, middleware...)
}

// middlewares resolves the middleware arguments from first on.
func (r *routes) middlewares(args []ast.Expr, first int) []mwRef {
	var out []mwRef
	for i := first; i < len(args); i++ {
		out = append(out, r.middleware(args[i]))
	}
	return out
}

// middleware names one middleware argument and finds the module function or literal behind it.
func (r *routes) middleware(expr ast.Expr) mwRef {
	expr = unparen(expr)
	switch expr := expr.(type) {
	case *ast.FuncLit:
		return mwRef{name: "inline", lit: r.literal(expr)}
	case *ast.CallExpr:
		if callee := r.callee(expr); callee != nil {
			return mwRef{name: displayName(callee), fn: r.moduleFunc(callee)}
		}
	case *ast.Ident, *ast.SelectorExpr:
		var obj types.Object
		if ident, ok := expr.(*ast.Ident); ok {
			obj = r.info.Uses[ident]
		} else {
			obj = r.selected(expr.(*ast.SelectorExpr))
		}
		if fn, ok := obj.(*types.Func); ok {
			return mwRef{name: displayName(fn), fn: r.moduleFunc(fn)}
		}
	}
	return mwRef{name: types.ExprString(expr)}
}

func (r *routes) moduleFunc(fn *types.Func) *types.Func {
	if fn.Pkg() != nil && r.f.program.Matched[fn.Pkg().Path()] {
		return fn.Origin()
	}
	return nil
}

// handler resolves a handler expression to the module functions or literal that handle, and the middleware applied
// to it inline.
func (r *routes) handler(expr ast.Expr, depth int) (handlerRef, []mwRef) {
	expr = unparen(expr)
	if depth > maxWrapperDepth {
		return handlerRef{name: types.ExprString(expr)}, nil
	}
	switch e := expr.(type) {
	case *ast.FuncLit:
		return handlerRef{name: "inline", lit: r.literal(e)}, nil
	case *ast.Ident, *ast.SelectorExpr:
		var obj types.Object
		if ident, ok := e.(*ast.Ident); ok {
			obj = r.info.Uses[ident]
		} else {
			obj = r.selected(e.(*ast.SelectorExpr))
		}
		switch obj := obj.(type) {
		case *types.Func:
			if fn := r.moduleFunc(obj); fn != nil {
				return handlerRef{name: displayName(fn), funcs: []*types.Func{fn}}, nil
			}
			return handlerRef{name: displayName(obj)}, nil
		case *types.Var:
			// A local holding a handler: what it is assigned.
			if values := r.assigned[obj]; len(values) > 0 {
				combined := handlerRef{}
				var middleware []mwRef
				for _, value := range values {
					found, wrapped := r.handler(value, depth+1)
					combined = combineHandlers(combined, found)
					middleware = append(middleware, wrapped...)
				}
				return combined, middleware
			}
		}
	case *ast.CallExpr:
		if tv, ok := r.info.Types[e.Fun]; ok && tv.IsType() && len(e.Args) == 1 {
			return r.handler(e.Args[0], depth+1)
		}
		callee := r.callee(e)
		if inner := r.handlerArg(e); inner != nil && callee != nil {
			found, middleware := r.handler(inner, depth+1)
			return found, append([]mwRef{{name: displayName(callee), fn: r.moduleFunc(callee)}}, middleware...)
		}
		if callee != nil {
			if fn := r.moduleFunc(callee); fn != nil {
				return handlerRef{name: displayName(fn), funcs: []*types.Func{fn}}, nil
			}
			return handlerRef{name: displayName(callee)}, nil
		}
	}
	// A value of a module type that serves HTTP itself.
	if t := r.info.TypeOf(expr); t != nil {
		obj, _, _ := types.LookupFieldOrMethod(t, true, nil, "ServeHTTP")
		if fn, ok := obj.(*types.Func); ok {
			if module := r.moduleFunc(fn); module != nil {
				return handlerRef{name: displayName(module), funcs: []*types.Func{module}}, nil
			}
		}
	}
	return handlerRef{name: types.ExprString(expr)}, nil
}

func combineHandlers(a, b handlerRef) handlerRef {
	if a.name == "" {
		return b
	}
	a.funcs = append(a.funcs, b.funcs...)
	if a.lit == nil {
		a.lit = b.lit
	}
	if b.name != a.name {
		a.name = a.name + " | " + b.name
	}
	return a
}

// literal summarizes an inline handler or middleware literal.
func (r *routes) literal(lit *ast.FuncLit) *fnFacts {
	facts := newFacts(nil, r.pkg, r.f.program.Fset.Position(lit.Pos()))
	r.f.summarize(r.info, lit.Body, facts)
	return facts
}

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
		sub, strip := r.mounted(args[handlerIndex])
		if sub != nil {
			r.f.mounts = append(r.f.mounts, mount{built.router, sub, strip})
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

// orphan is a router value the analysis can't trace (a receiver of an unknown origin), kept as a root if nothing
// reaches it.
type orphan struct {
	alias     *alias
	framework string
}

// displayName names a function as code does: `pkg.Func`, or `Type.Method`.
func displayName(fn *types.Func) string {
	if name := receiverName(fn); name != "" {
		return name + "." + fn.Name()
	}
	if fn.Pkg() != nil {
		return fn.Pkg().Name() + "." + fn.Name()
	}
	return fn.Name()
}
