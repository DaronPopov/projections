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
	"flag"
	"go/ast"
	"go/types"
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
	// limitations are what this extraction leaves out, beyond the extractor's own (see mountings).
	limitations []string
	// params are the parameters of the module's declared functions, which are holders when of a kept type.
	params map[*types.Var]bool
	// literals are the route and middleware literals, once holders are resolved (see resolveHeld).
	literals []*fnFacts
	// held is every value the module stores in each holder (see flows_held.go).
	held map[holder][]heldValue
	// flagChecks are the module's own flag-check functions inputs.flagChecks names (see markFlagChecks).
	flagChecks names
	// imports are the module packages each module package imports; mains the main packages; registering the packages
	// that register routes; and scope, once set, the packages interface calls may resolve into (see limitScope).
	imports     map[string][]string
	mains       map[string]bool
	registering map[string]bool
	scope       map[string]bool
}

func flowsMode() mode {
	f := &flows{
		funcs: map[*types.Func]*fnFacts{}, sinks: map[string]*sink{}, implemented: map[*types.Func][]*types.Func{},
		hosts: map[string]map[string]bool{}, services: map[string]map[string]bool{}, drivers: map[string]bool{},
		vars: map[*types.Var]*alias{}, results: map[resultKey]*alias{}, held: map[holder][]heldValue{},
		imports: map[string][]string{}, mains: map[string]bool{}, registering: map[string]bool{},
		params: map[*types.Var]bool{},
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
		options: func(set *flag.FlagSet) {
			set.Var(&f.flagChecks, "flag-check", "a module function whose first string parameter is a feature flag's key (repeatable)")
		},
	}
}

// visit summarizes one package's functions and walks it for routes. Test support is skipped (see testSupport).
func (f *flows) visit(pkg *types.Package, files []*ast.File, info *types.Info) {
	if testSupport(pkg) {
		return
	}
	for _, imported := range pkg.Imports() {
		if f.program.Matched[imported.Path()] {
			f.imports[pkg.Path()] = append(f.imports[pkg.Path()], imported.Path())
		}
	}
	if pkg.Name() == "main" {
		f.mains[pkg.Path()] = true
	}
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
	f.recordParams(files, info)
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
		routes: map[*ast.CallExpr]*gorillaBuilder{}, assigned: map[*types.Var][]ast.Expr{}, resulted: map[*types.Var][]holder{},
		routeVars: map[*types.Var]*gorillaBuilder{}}
	registered := len(f.registrations)
	walker.walkPackage(files)
	if len(f.registrations) > registered {
		f.registering[pkg.Path()] = true
	}
}

func stringValue(tv types.TypeAndValue) (string, bool) {
	text := tv.Value.ExactString()
	if len(text) < 2 || text[0] != '"' {
		return "", false
	}
	return strings.Trim(tv.Value.String(), "\""), true
}
