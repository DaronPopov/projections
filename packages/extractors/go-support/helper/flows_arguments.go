package main

// The constant paths, prefixes and methods registrations name.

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

func (r *routes) allMethods(args []ast.Expr) []string {
	var out []string
	for _, arg := range args {
		out = append(out, r.methods(arg)...)
	}
	return out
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
