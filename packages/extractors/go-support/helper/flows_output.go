package main

// The output graph: routes, the functions they reach and the sinks and flags those use, as direct relationships.

import (
	"go/types"
	"path/filepath"
	"strings"
)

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
	f.limitScope()
	f.resolveHeld()
	f.resolveSQL()
	f.markFlagChecks()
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
			literals = append(literals, h.lits...)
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
	folds := f.folds(drawn)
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
		if names := folds[fn]; len(names) > 0 {
			entity.Data["folds"] = names
		}
		if facts != nil {
			entity.Evidence = evidence(facts.file, facts.line)
		}
		g.entity(entity)
		g.relate("contains", pkgID, id, nil)
		return id
	}
	sinkClients := map[string]map[string]bool{}
	// sinkID draws a sink, listing the clients the drawn functions reach it with.
	sinkID := func(key string, clients map[string]bool) string {
		s := f.sinks[key]
		system := f.system(s)
		id := "sink:" + s.kind + ":" + slug(system)
		if sinkClients[id] == nil {
			sinkClients[id] = map[string]bool{}
		}
		for client := range clients {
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
						g.relate(kind, from, sinkID(key, facts.clients[key]), map[string]any{"sink": f.sinks[key].kind})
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
				if facts := f.funcs[fn]; facts != nil {
					for key := range f.reachedBy(facts) {
						reached[key] = true
					}
				}
			}
			for _, lit := range h.lits {
				edges(id, lit)
				for key := range f.reachedBy(lit) {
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
