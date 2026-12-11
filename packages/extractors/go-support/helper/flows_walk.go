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
	"go/types"
)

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
				r.recordResults(node.Lhs, node.Rhs)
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
				r.current = fn
				r.function(fn.Type().(*types.Signature), decl.Body, func(i int) *alias { return r.f.resultAlias(fn, i) })
				r.current = nil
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
		// A literal's returns are its own, not its writer's.
		writer, writerLit := r.current, r.currentLit
		r.current, r.currentLit = nil, node
		defer func() { r.current, r.currentLit = writer, writerLit }()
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
		r.holdAssign(node.Lhs, node.Rhs)
	case *ast.ValueSpec:
		lhs := make([]ast.Expr, len(node.Names))
		for i, name := range node.Names {
			lhs[i] = name
		}
		r.assign(lhs, node.Values)
		r.holdAssign(lhs, node.Values)
	case *ast.ReturnStmt:
		r.holdReturn(node.Results)
		if len(node.Results) == len(r.results) {
			for i, result := range node.Results {
				flow(r.results[i], r.eval(result))
			}
		}
	case *ast.CompositeLit:
		r.composite(node)
		r.holdComposite(node)
	case *ast.CallExpr:
		r.call(node)
		r.holdArgs(node)
	}
	return true
}
