package main

// Noise rules: which module packages a flow may reach through an interface, which packages are test support, and
// which URL hosts aren't outside services.

import (
	"go/types"
	"net"
	"sort"
	"strings"
)

// testSupport reports whether a package is test support by Go's naming convention (`storetest`, as net/http/httptest
// is). It is skipped: its fakes aren't implementations a request reaches, and its routes aren't the service's.
func testSupport(pkg *types.Package) bool {
	return strings.HasSuffix(pkg.Name(), "test")
}

// loopback reports whether a URL host names this machine (localhost, 127.0.0.0/8, ::1): a call there reaches a
// sidecar or a local test server, not an outside service the module depends on by name. Hostnames are compared without
// case or a trailing dot, as DNS does.
func loopback(host string) bool {
	host = strings.TrimSuffix(strings.ToLower(host), ".")
	if host == "localhost" || strings.HasSuffix(host, ".localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// named is what a client call reaches: the hosts (or services) the function's own strings name, else the one its
// package's strings name, else the generic system. A loopback host is drawn as the generic system: a function whose
// only URLs are on this machine reaches a sidecar, not the outside host another function in its package names.
func (f *flows) named(own []string, pkg map[string]bool, generic string) []string {
	if len(own) > 0 {
		return outside(unique(own), generic)
	}
	if len(pkg) == 1 {
		for only := range pkg {
			return outside([]string{only}, generic)
		}
	}
	return []string{generic}
}

// outside is names without loopback hosts, or the generic system when only loopback hosts are left.
func outside(names []string, generic string) []string {
	kept := []string{}
	for _, name := range names {
		if !loopback(name) {
			kept = append(kept, name)
		}
	}
	if len(kept) == 0 {
		return []string{generic}
	}
	return kept
}

// limitScope sets which packages an interface call may resolve into: the packages the main packages serving the routes
// import, directly or not, and those main packages. A module with no main package that reaches a package registering
// routes (a library) isn't limited. An implementation the service never links isn't one a request can take.
func (f *flows) limitScope() {
	mains := sortedKeys(f.mains)
	scope := map[string]bool{}
	for _, main := range mains {
		closure := f.importClosure(main)
		serves := false
		for pkg := range f.registering {
			serves = serves || closure[pkg]
		}
		if serves {
			for pkg := range closure {
				scope[pkg] = true
			}
		}
	}
	if len(scope) > 0 {
		f.scope = scope
	}
}

// importClosure is a module package and every module package it imports, directly or not.
func (f *flows) importClosure(root string) map[string]bool {
	closure := map[string]bool{root: true}
	stack := []string{root}
	for len(stack) > 0 {
		pkg := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		imports := append([]string(nil), f.imports[pkg]...)
		sort.Strings(imports)
		for _, imported := range imports {
			if !closure[imported] {
				closure[imported] = true
				stack = append(stack, imported)
			}
		}
	}
	return closure
}

// inScope reports whether an interface call may resolve into pkg.
func (f *flows) inScope(pkg *types.Package) bool {
	return f.scope == nil || f.scope[pkg.Path()]
}
