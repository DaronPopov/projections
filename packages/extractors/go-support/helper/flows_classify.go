package main

// Classifying a call outside the module as a sink, and naming what it reaches.

import (
	"go/types"
	"net/url"
	"strings"
)

// sinkCall is what one call into a sink package reaches, and how: reads, writes or calls.
type sinkCall struct{ kind, system, client, access string }

// under reports whether path is prefix or a package below it.
func under(path, prefix string) bool {
	return path == prefix || strings.HasPrefix(path, prefix+"/")
}

// classifySink says what a call to fn, declared outside the module, reaches, if it is a sink.
func classifySink(fn *types.Func) (sinkCall, bool) {
	if fn.Pkg() == nil {
		return sinkCall{}, false
	}
	path := fn.Pkg().Path()
	for _, rule := range sinkRules {
		if !under(path, rule.prefix) {
			continue
		}
		for _, helper := range rule.skip {
			if strings.Contains(strings.TrimPrefix(path, rule.prefix), "/"+helper) {
				return sinkCall{}, false
			}
		}
		if rule.accept != nil && !rule.accept(fn) {
			return sinkCall{}, false
		}
		return sinkCall{rule.kind, rule.system, rule.client, access(rule.kind, fn)}, true
	}
	if kind, system, client, ok := cloudSink(path); ok {
		return sinkCall{kind, system, client, access(kind, fn)}, true
	}
	if service, ok := grpcStub(fn); ok {
		return sinkCall{sinkGRPC, service, "grpc-go", accessCalls}, true
	}
	return sinkCall{}, false
}

// grpcStub recognizes a method of a generated gRPC client from another module: its last parameter is
// `...grpc.CallOption`. The service is the client type's name without `Client`, qualified by its package.
func grpcStub(fn *types.Func) (string, bool) {
	signature, ok := fn.Type().(*types.Signature)
	if !ok || signature.Recv() == nil || !signature.Variadic() {
		return "", false
	}
	last := signature.Params().At(signature.Params().Len() - 1).Type()
	slice, ok := last.(*types.Slice)
	if !ok {
		return "", false
	}
	named, ok := types.Unalias(slice.Elem()).(*types.Named)
	if !ok || named.Obj().Pkg() == nil || named.Obj().Name() != "CallOption" || !under(named.Obj().Pkg().Path(), "google.golang.org/grpc") {
		return "", false
	}
	service := strings.TrimSuffix(receiverName(fn), "Client")
	return "gRPC " + fn.Pkg().Name() + "." + service, true
}

// receiverName is the name of a method's receiver type, without a pointer, or "" for a function.
func receiverName(fn *types.Func) string {
	signature, ok := fn.Type().(*types.Signature)
	if !ok || signature.Recv() == nil {
		return ""
	}
	t := types.Unalias(signature.Recv().Type())
	if pointer, ok := t.(*types.Pointer); ok {
		t = types.Unalias(pointer.Elem())
	}
	if named, ok := t.(*types.Named); ok {
		return named.Obj().Name()
	}
	return ""
}

// sqlDrivers maps the packages that name a SQL database (drivers and dialects a module imports) to the system.
var sqlDrivers = []struct{ prefix, system string }{
	{"github.com/lib/pq", "PostgreSQL"},
	{"github.com/jackc/pgx", "PostgreSQL"},
	{"gorm.io/driver/postgres", "PostgreSQL"},
	{"github.com/uptrace/bun/dialect/pgdialect", "PostgreSQL"},
	{"github.com/go-pg/pg", "PostgreSQL"},
	{"github.com/go-sql-driver/mysql", "MySQL"},
	{"gorm.io/driver/mysql", "MySQL"},
	{"github.com/uptrace/bun/dialect/mysqldialect", "MySQL"},
	{"github.com/mattn/go-sqlite3", "SQLite"},
	{"modernc.org/sqlite", "SQLite"},
	{"gorm.io/driver/sqlite", "SQLite"},
	{"github.com/glebarez/sqlite", "SQLite"},
	{"github.com/glebarez/go-sqlite", "SQLite"},
	{"github.com/ncruces/go-sqlite3", "SQLite"},
	{"github.com/uptrace/bun/dialect/sqlitedialect", "SQLite"},
	{"github.com/microsoft/go-mssqldb", "SQL Server"},
	{"github.com/denisenkom/go-mssqldb", "SQL Server"},
	{"gorm.io/driver/sqlserver", "SQL Server"},
	{"github.com/ClickHouse/clickhouse-go", "ClickHouse"},
}

// sqlDriverSystem names the SQL database an import names, if it is a driver or dialect.
func sqlDriverSystem(path string) (string, bool) {
	for _, driver := range sqlDrivers {
		if under(path, driver.prefix) {
			return driver.system, true
		}
	}
	return "", false
}

// urlHost is the host of an absolute http or https URL in text, or "". A loopback host is kept, so a call there counts
// as naming its host, but never names an outside service (see named).
func urlHost(text string) string {
	if !strings.HasPrefix(text, "http://") && !strings.HasPrefix(text, "https://") {
		return ""
	}
	parsed, err := url.Parse(text)
	if err != nil || parsed.Host == "" || strings.ContainsAny(parsed.Host, "%{}") {
		return ""
	}
	return parsed.Hostname()
}

// grpcService is the service of a gRPC full method name (`/inventory.v1.Inventory/Get`), or "".
func grpcService(text string) string {
	parts := strings.Split(text, "/")
	if len(parts) != 3 || parts[0] != "" || !strings.Contains(parts[1], ".") || parts[2] == "" {
		return ""
	}
	for _, r := range parts[1] + parts[2] {
		if !(r == '.' || r == '_' || r >= '0' && r <= '9' || r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z') {
			return ""
		}
	}
	return parts[1]
}
