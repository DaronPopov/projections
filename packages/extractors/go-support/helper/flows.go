package main

// The flows mode: each HTTP route the matched packages register (net/http,
// chi, gorilla/mux, gin, echo and fiber), the module functions its handler and
// middleware reach, and the storage and outside services those reach, as
// architecture/v0. See flows_routes.go for route discovery, flows_calls.go for
// the call graph and flows_sinks.go for what counts as a sink.
//
// The graph is of direct relationships, never of paths: routes call their
// handlers and middleware, functions call functions, read and write storage,
// call outside services and are gated by feature flags. A function with one
// caller in its own package is folded into that caller, so a private chain is
// one component; every other function a route reaches is drawn, inside a
// boundary for its package. A change to one function's calls is then one
// changed relationship, however many routes reach it; what each route reaches
// is derived in metadata.reaches. Routes sharing their leading path segments
// are grouped in a boundary of their own.

import (
	"go/ast"
	"go/types"
	"path/filepath"
	"sort"
	"strings"
)

// flows is the state of the mode, filled as packages are visited.
type flows struct {
	program *loaded
	funcs   map[*types.Func]*fnFacts
	// order is the summarized functions in the order they were seen, for a deterministic traversal.
	order       []*types.Func
	sinks       map[string]*sink
	named_      []*types.Named
	implemented map[*types.Func][]*types.Func
	reaches     map[*types.Func]map[string]bool
	// hosts and services are the URL hosts and gRPC services each package's strings name.
	hosts    map[string]map[string]bool
	services map[string]map[string]bool
	drivers  map[string]bool
	sqlName  string

	vars            map[*types.Var]*alias
	results         map[resultKey]*alias
	defaultServeMux *alias
	routers         []*router
	registrations   []*registration
	mounts          []mount
	uses            []use
	dispatched      []dispatch
	orphans         []orphan
	aliases         []*alias
}

func flowsMode() mode {
	f := &flows{
		funcs: map[*types.Func]*fnFacts{}, sinks: map[string]*sink{}, implemented: map[*types.Func][]*types.Func{},
		hosts: map[string]map[string]bool{}, services: map[string]map[string]bool{}, drivers: map[string]bool{},
		vars: map[*types.Var]*alias{}, results: map[resultKey]*alias{},
	}
	return mode{
		visit: func(program *loaded, pkg *types.Package, files []*ast.File, info *types.Info) {
			f.program = program
			f.visit(pkg, files, info)
		},
		run: func(program *loaded) (any, error) {
			f.program = program
			return f.output()
		},
	}
}

// visit summarizes one package's functions and walks it for routes.
func (f *flows) visit(pkg *types.Package, files []*ast.File, info *types.Info) {
	hosts, services := map[string]bool{}, map[string]bool{}
	for _, file := range files {
		for _, spec := range file.Imports {
			path := strings.Trim(spec.Path.Value, "\"`")
			if system, ok := sqlDriverSystem(path); ok {
				f.drivers[system] = true
			}
		}
		ast.Inspect(file, func(node ast.Node) bool {
			if lit, ok := node.(*ast.BasicLit); ok {
				if tv, ok := info.Types[lit]; ok && tv.Value != nil {
					if text, ok := stringValue(tv); ok {
						if host := urlHost(text); host != "" {
							hosts[host] = true
						}
						if service := grpcService(text); service != "" {
							services[service] = true
						}
					}
				}
			}
			return true
		})
	}
	f.hosts[pkg.Path()], f.services[pkg.Path()] = hosts, services
	for _, name := range pkg.Scope().Names() {
		if typeName, ok := pkg.Scope().Lookup(name).(*types.TypeName); ok && !typeName.IsAlias() {
			if named, ok := typeName.Type().(*types.Named); ok && named.TypeParams().Len() == 0 && !types.IsInterface(named) {
				f.named_ = append(f.named_, named)
			}
		}
	}
	for _, file := range files {
		for _, decl := range file.Decls {
			fn, ok := decl.(*ast.FuncDecl)
			if !ok || fn.Body == nil {
				continue
			}
			obj, ok := info.Defs[fn.Name].(*types.Func)
			if !ok {
				continue
			}
			facts := newFacts(obj, pkg, f.program.Fset.Position(fn.Name.Pos()))
			f.summarize(info, fn.Body, facts)
			f.funcs[obj] = facts
			f.order = append(f.order, obj)
		}
	}
	walker := &routes{f: f, pkg: pkg, info: info, calls: map[*ast.CallExpr]*alias{},
		routes: map[*ast.CallExpr]*gorillaBuilder{}, assigned: map[*types.Var][]ast.Expr{}}
	walker.walkPackage(files)
}

func stringValue(tv types.TypeAndValue) (string, bool) {
	text := tv.Value.ExactString()
	if len(text) < 2 || text[0] != '"' {
		return "", false
	}
	return strings.Trim(tv.Value.String(), "\""), true
}

// settle solves the points-to analysis: every alias holds the routers that flow to it.
func (f *flows) settle() {
	for _, call := range f.dispatched {
		for _, fn := range f.implementations(call.method) {
			signature := fn.Type().(*types.Signature)
			if call.index < signature.Params().Len() {
				flow(f.varAlias(signature.Params().At(call.index)), call.value)
			}
		}
	}
	var all []*alias
	seen := map[*alias]bool{}
	var collect func(a *alias)
	collect = func(a *alias) {
		if a == nil || seen[a] {
			return
		}
		seen[a] = true
		all = append(all, a)
		for _, next := range a.flows {
			collect(next)
		}
	}
	for _, a := range f.vars {
		collect(a)
	}
	for _, a := range f.results {
		collect(a)
	}
	for _, reg := range f.registrations {
		collect(reg.alias)
	}
	for _, m := range f.mounts {
		collect(m.parent)
		collect(m.child)
	}
	for _, u := range f.uses {
		collect(u.alias)
	}
	for _, r := range f.routers {
		collect(r.parent)
	}
	collect(f.defaultServeMux)
	for _, a := range f.aliases {
		collect(a)
	}
	work := append([]*alias(nil), all...)
	for len(work) > 0 {
		a := work[len(work)-1]
		work = work[:len(work)-1]
		for _, next := range a.flows {
			grew := false
			for r := range a.points {
				if !next.points[r] {
					next.points[r] = true
					grew = true
				}
			}
			if grew {
				work = append(work, next)
			}
		}
	}
	// An alias no router reaches (a parameter of a function only tests call, a receiver of unknown origin) holds a
	// router of its own, a root, so what's registered on it keeps its own path.
	implicit := func(a *alias, framework string) {
		if a != nil && len(a.points) == 0 {
			a.points[f.newRouter(framework)] = true
		}
	}
	for _, reg := range f.registrations {
		if reg.unless == nil || len(reg.unless.points) == 0 {
			implicit(reg.alias, reg.framework)
		}
	}
	for _, m := range f.mounts {
		implicit(m.parent, "")
	}
	for _, r := range f.routers {
		if r.parent != nil {
			implicit(r.parent, r.framework)
			for parent := range r.parent.points {
				if parent != r {
					r.links = append(r.links, routerLink{parent, r.parentPrefix, r.parentMW})
				}
			}
		}
	}
	for _, m := range f.mounts {
		for parent := range m.parent.points {
			for child := range m.child.points {
				if parent != child {
					child.links = append(child.links, routerLink{parent, m.prefix, nil})
				}
			}
		}
	}
	for _, u := range f.uses {
		for r := range u.alias.points {
			r.middleware = append(r.middleware, u.middleware...)
		}
	}
}

// mounting is one way a router is reached from a root: the prefix and the middleware applied along it.
type mounting struct {
	prefix     string
	middleware []mwRef
}

// maxMountings bounds the ways one router is reached, so a router mounted in many places can't multiply its routes
// without bound.
const maxMountings = 16

// mountings lists how r is reached from the roots, memoized; a cycle ends a path.
func (f *flows) mountings(r *router, memo map[*router][]mounting, visiting map[*router]bool) []mounting {
	if found, ok := memo[r]; ok {
		return found
	}
	if visiting[r] {
		return nil
	}
	visiting[r] = true
	defer delete(visiting, r)
	var out []mounting
	for _, link := range r.links {
		for _, above := range f.mountings(link.parent, memo, visiting) {
			middleware := append(append(append([]mwRef(nil), above.middleware...), link.middleware...), r.middleware...)
			out = append(out, mounting{joinPath(above.prefix, link.prefix), middleware})
			if len(out) >= maxMountings {
				break
			}
		}
	}
	if len(out) == 0 {
		out = []mounting{{"", append([]mwRef(nil), r.middleware...)}}
	}
	memo[r] = out
	return out
}

// route is one method and path, with every registration of it.
type route struct {
	method, path string
	frameworks   map[string]bool
	handlers     []handlerRef
	middleware   []mwRef
	file         string
	line         int
}

func (f *flows) routes() []*route {
	memo := map[*router][]mounting{}
	byID := map[string]*route{}
	for _, reg := range f.registrations {
		if reg.unless != nil && len(reg.unless.points) > 0 {
			continue
		}
		routers := sortedRouters(reg.alias.points, f.routers)
		for _, r := range routers {
			for _, m := range f.mountings(r, memo, map[*router]bool{}) {
				for _, method := range reg.methods {
					path := joinPath(m.prefix, reg.path)
					if path == "" {
						path = "/"
					}
					id := method + " " + path
					found := byID[id]
					if found == nil {
						found = &route{method: method, path: path, frameworks: map[string]bool{}, file: reg.file, line: reg.line}
						byID[id] = found
					}
					found.frameworks[reg.framework] = true
					found.handlers = append(found.handlers, reg.handler)
					found.middleware = append(found.middleware, m.middleware...)
					found.middleware = append(found.middleware, reg.middleware...)
				}
			}
		}
	}
	out := make([]*route, 0, len(byID))
	for _, r := range byID {
		out = append(out, r)
	}
	sort.Slice(out, func(i, j int) bool { return routeID(out[i]) < routeID(out[j]) })
	return out
}

// sortedRouters lists a set of routers in the order they were made, for determinism.
func sortedRouters(set map[*router]bool, order []*router) []*router {
	var out []*router
	for _, r := range order {
		if set[r] {
			out = append(out, r)
		}
	}
	return out
}

func routeID(r *route) string { return "route:" + r.method + " " + r.path }

type flowEntity struct {
	ID       string         `json:"id"`
	Kind     string         `json:"kind"`
	Label    string         `json:"label"`
	Data     map[string]any `json:"data,omitempty"`
	Evidence []apiEvidence  `json:"evidence,omitempty"`
}

type flowRelationship struct {
	ID   string         `json:"id"`
	Kind string         `json:"kind"`
	From string         `json:"from"`
	To   string         `json:"to"`
	Data map[string]any `json:"data,omitempty"`
}

// graph accumulates the output, deduplicated by ID.
type graph struct {
	entities      map[string]*flowEntity
	relationships map[string]*flowRelationship
}

func (g *graph) entity(e *flowEntity) *flowEntity {
	if found, ok := g.entities[e.ID]; ok {
		return found
	}
	g.entities[e.ID] = e
	return e
}

func (g *graph) relate(kind, from, to string, data map[string]any) {
	id := kind + ":" + from + "->" + to
	if _, ok := g.relationships[id]; !ok {
		g.relationships[id] = &flowRelationship{ID: id, Kind: kind, From: from, To: to, Data: data}
	}
}

func (f *flows) output() (any, error) {
	root, err := filepath.Abs(f.program.Dir)
	if err != nil {
		return nil, err
	}
	f.resolveSQL()
	f.propagateFlags()
	f.reach()
	f.settle()
	g := &graph{entities: map[string]*flowEntity{}, relationships: map[string]*flowRelationship{}}
	evidence := func(file string, line int) []apiEvidence {
		if file == "" {
			return nil
		}
		relative, err := filepath.Rel(root, file)
		if err != nil || strings.HasPrefix(relative, "..") {
			return nil
		}
		return []apiEvidence{{Kind: "source", Source: filepath.ToSlash(relative), Location: map[string]int{"line": line}}}
	}
	routes := f.routes()
	roles := map[*types.Func]string{}
	var literals []*fnFacts
	for _, r := range routes {
		for _, h := range r.handlers {
			for _, fn := range h.funcs {
				roles[fn] = "handler"
			}
			if h.lit != nil {
				literals = append(literals, h.lit)
			}
		}
		for _, m := range r.middleware {
			if m.fn != nil && roles[m.fn] == "" {
				roles[m.fn] = "middleware"
			}
			if m.lit != nil {
				literals = append(literals, m.lit)
			}
		}
	}
	drawn := f.drawn(roles, literals)
	component := func(fn *types.Func) string {
		facts := f.funcs[fn]
		id := "func:" + fn.FullName()
		pkgID := "package:" + fn.Pkg().Path()
		g.entity(&flowEntity{ID: pkgID, Kind: "package", Label: f.packageLabel(fn.Pkg()), Data: map[string]any{"importPath": fn.Pkg().Path()}})
		kind := roles[fn]
		if kind == "" {
			kind = "function"
		}
		entity := &flowEntity{ID: id, Kind: kind, Label: shortName(fn), Data: map[string]any{"function": fn.FullName()}}
		if facts != nil {
			entity.Evidence = evidence(facts.file, facts.line)
		}
		g.entity(entity)
		g.relate("contains", pkgID, id, nil)
		return id
	}
	sinkClients := map[string]map[string]bool{}
	sinkID := func(key string) string {
		s := f.sinks[key]
		system := f.system(s)
		id := "sink:" + s.kind + ":" + slug(system)
		if sinkClients[id] == nil {
			sinkClients[id] = map[string]bool{}
		}
		for client := range s.clients {
			sinkClients[id][client] = true
		}
		g.entity(&flowEntity{ID: id, Kind: s.kind, Label: system, Data: map[string]any{}}).Data["clients"] = sortedKeys(sinkClients[id])
		return id
	}
	// edges draws what start (a drawn function's or a route's literal's summary) does directly: its calls to drawn
	// functions, its reads, writes and calls of sinks, and the flags it checks, through the functions folded into it.
	edges := func(from string, start *fnFacts) {
		visited := map[*fnFacts]bool{}
		stack := []*fnFacts{start}
		for len(stack) > 0 {
			facts := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			if visited[facts] {
				continue
			}
			visited[facts] = true
			for _, key := range sortedKeys(facts.sinks) {
				uses := facts.access[key]
				for _, kind := range []string{accessReads, accessWrites, accessCalls} {
					// A client's other calls (Prepare, Next, Close) are part of reading or writing it.
					if uses[kind] && (kind != accessCalls || !uses[accessReads] && !uses[accessWrites]) {
						g.relate(kind, from, sinkID(key), map[string]any{"sink": f.sinks[key].kind})
					}
				}
			}
			for _, key := range sortedKeys(facts.flags) {
				flagID := "flag:" + key
				g.entity(&flowEntity{ID: flagID, Kind: "flag", Label: key, Data: map[string]any{"provider": facts.flags[key]}})
				g.relate("gated-by", from, flagID, nil)
			}
			for _, callee := range f.callees(facts) {
				switch {
				case drawn[callee]:
					g.relate("calls", from, component(callee), nil)
				case f.funcs[callee] != nil:
					stack = append(stack, f.funcs[callee])
				}
			}
		}
	}
	for _, fn := range f.order {
		if drawn[fn] {
			edges(component(fn), f.funcs[fn])
		}
	}
	frameworks := map[string]bool{}
	reaches := map[string][]string{}
	for _, r := range routes {
		id := routeID(r)
		var handlerNames, middlewareNames []string
		reached := map[string]bool{}
		for _, h := range r.handlers {
			handlerNames = append(handlerNames, h.name)
			for _, fn := range h.funcs {
				g.relate("calls", id, component(fn), map[string]any{"role": "handler"})
				for key := range f.reachedBy(f.funcs[fn]) {
					reached[key] = true
				}
			}
			if h.lit != nil {
				edges(id, h.lit)
				for key := range f.reachedBy(h.lit) {
					reached[key] = true
				}
			}
		}
		for _, m := range r.middleware {
			middlewareNames = append(middlewareNames, m.name)
			switch {
			case m.fn != nil && f.funcs[m.fn] != nil:
				g.relate("calls", id, component(m.fn), map[string]any{"role": "middleware"})
				for key := range f.reachedBy(f.funcs[m.fn]) {
					reached[key] = true
				}
			case m.lit != nil:
				edges(id, m.lit)
				for key := range f.reachedBy(m.lit) {
					reached[key] = true
				}
			}
		}
		var systems []string
		for key := range reached {
			systems = append(systems, f.system(f.sinks[key]))
		}
		reaches[id] = unique(systems)
		names := sortedKeys(r.frameworks)
		for _, name := range names {
			frameworks[name] = true
		}
		data := map[string]any{
			"method":     r.method,
			"path":       r.path,
			"framework":  strings.Join(names, ", "),
			"handler":    strings.Join(unique(handlerNames), ", "),
			"middleware": ordered(middlewareNames),
		}
		g.entity(&flowEntity{ID: id, Kind: "route", Label: r.method + " " + r.path, Data: data, Evidence: evidence(r.file, r.line)})
	}
	groupRoutes(g, routes)
	return f.document(g, sortedKeys(frameworks), reaches), nil
}

// drawn decides which functions are components of their own: of the functions the routes reach, those that serve
// a route, are called from another package, or are called from more than one function (or none, as one only a
// route's literal calls). Any other function has one caller, in its own package, and is folded into it, so its
// calls are drawn from that caller. The rule never depends on what a function reaches, so a function that gains a
// call changes one relationship, not the drawing of every route that reaches it.
func (f *flows) drawn(roles map[*types.Func]string, literals []*fnFacts) map[*types.Func]bool {
	callers := map[*types.Func]map[*types.Func]bool{}
	for _, fn := range f.order {
		for _, callee := range f.callees(f.funcs[fn]) {
			if callers[callee] == nil {
				callers[callee] = map[*types.Func]bool{}
			}
			callers[callee][fn] = true
		}
	}
	reachable := map[*types.Func]bool{}
	var queue []*types.Func
	visit := func(fn *types.Func) {
		if !reachable[fn] && f.funcs[fn] != nil {
			reachable[fn] = true
			queue = append(queue, fn)
		}
	}
	for _, fn := range f.order {
		if roles[fn] != "" {
			visit(fn)
		}
	}
	for _, literal := range literals {
		for _, callee := range f.callees(literal) {
			visit(callee)
		}
	}
	for len(queue) > 0 {
		fn := queue[0]
		queue = queue[1:]
		for _, callee := range f.callees(f.funcs[fn]) {
			visit(callee)
		}
	}
	drawn := map[*types.Func]bool{}
	for fn := range reachable {
		only := callers[fn]
		folded := len(only) == 1
		for caller := range only {
			folded = folded && caller.Pkg() == fn.Pkg() && caller != fn
		}
		drawn[fn] = roles[fn] != "" || !folded
	}
	return drawn
}

// routeGroupMinimum is how many routes must share a group's prefix for it to become a boundary.
const routeGroupMinimum = 2

// groupRoutes draws routes that share their leading path segments in a boundary: the first segment, and the next
// while the segment is `api` or a version (`/api/v1/items`), so a large API folds into its resources.
func groupRoutes(g *graph, routes []*route) {
	groups := map[string][]*route{}
	for _, r := range routes {
		if prefix := groupPrefix(r.path); prefix != "" {
			groups[prefix] = append(groups[prefix], r)
		}
	}
	for prefix, members := range groups {
		if len(members) < routeGroupMinimum {
			continue
		}
		id := "routes:" + prefix
		g.entity(&flowEntity{ID: id, Kind: "module", Label: prefix, Data: map[string]any{"prefix": prefix}})
		for _, r := range members {
			g.relate("contains", id, routeID(r), nil)
		}
	}
}

// maxGroupSegments bounds how many leading segments name a route group.
const maxGroupSegments = 3

func groupPrefix(path string) string {
	if !strings.HasPrefix(path, "/") {
		return ""
	}
	segments := strings.Split(strings.Trim(path, "/"), "/")
	var kept []string
	for _, segment := range segments {
		if segment == "" || strings.ContainsAny(segment, "{}:*") || len(kept) == maxGroupSegments {
			break
		}
		kept = append(kept, segment)
		if !(segment == "api" || isVersion(segment)) {
			break
		}
	}
	// A path that is only its prefix (`/items` beside `/items/{id}`) belongs with it.
	if len(kept) == 0 {
		return ""
	}
	return "/" + strings.Join(kept, "/")
}

func isVersion(segment string) bool {
	return len(segment) > 1 && segment[0] == 'v' && isDigits(segment[1:])
}

// document is the architecture/v0 extraction, sorted.
func (f *flows) document(g *graph, frameworks []string, reaches map[string][]string) map[string]any {
	entities := make([]*flowEntity, 0, len(g.entities))
	for _, e := range g.entities {
		entities = append(entities, e)
	}
	sort.Slice(entities, func(i, j int) bool { return entities[i].ID < entities[j].ID })
	relationships := make([]*flowRelationship, 0, len(g.relationships))
	for _, r := range g.relationships {
		relationships = append(relationships, r)
	}
	sort.Slice(relationships, func(i, j int) bool { return relationships[i].ID < relationships[j].ID })
	if frameworks == nil {
		frameworks = []string{}
	}
	return map[string]any{
		"protocolVersion": 0,
		"schema":          "architecture/v0",
		"entities":        entities,
		"relationships":   relationships,
		"metadata": map[string]any{"ecosystem": "go", "module": f.program.Module, "frameworks": frameworks,
			// What each route reaches, derived from the relationships: a fact about the flows, never a change of its own.
			"reaches": reaches},
	}
}

// resolveSQL names the database generic SQL sinks reach: the one the module's drivers name, when they name one.
func (f *flows) resolveSQL() {
	if len(f.drivers) == 1 {
		for only := range f.drivers {
			f.sqlName = only
		}
	}
}

// system is what a sink reaches, its SQL database named (see resolveSQL).
func (f *flows) system(s *sink) string {
	if s.kind == sinkDatabase && s.system == sqlSystem && f.sqlName != "" {
		return f.sqlName
	}
	return s.system
}

// packageLabel names a package by its directory in the module, or its name for the module's own.
func (f *flows) packageLabel(pkg *types.Package) string {
	if f.program.Module != "" {
		if rest, ok := strings.CutPrefix(pkg.Path(), f.program.Module+"/"); ok {
			return rest
		}
		if pkg.Path() == f.program.Module {
			return pkg.Name()
		}
	}
	return pkg.Path()
}

// shortName names a function within its package: `listItems`, or `Handler.List` for a method.
func shortName(fn *types.Func) string {
	if name := receiverName(fn); name != "" {
		return name + "." + fn.Name()
	}
	return fn.Name()
}

func slug(text string) string {
	var b strings.Builder
	dash := false
	for _, r := range strings.ToLower(text) {
		if r >= 'a' && r <= 'z' || r >= '0' && r <= '9' || r == '.' {
			b.WriteRune(r)
			dash = false
		} else if !dash && b.Len() > 0 {
			b.WriteByte('-')
			dash = true
		}
	}
	return strings.TrimSuffix(b.String(), "-")
}

func sortedKeys[V any](m map[string]V) []string {
	out := make([]string, 0, len(m))
	for key := range m {
		out = append(out, key)
	}
	sort.Strings(out)
	return out
}

// ordered removes repeats, keeping the first of each: middleware runs in order.
func ordered(values []string) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, value := range values {
		if !seen[value] {
			seen[value] = true
			out = append(out, value)
		}
	}
	return out
}
