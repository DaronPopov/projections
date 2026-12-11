package main

import (
	"go/types"
	"strings"
	"testing"
)

// A helper built with an older Go than the module's meets export data it can't read: the importer's panic is an error
// that says to rebuild the helper with the project's Go.
func TestNewerExportDataIsAnErrorNamingTheFix(t *testing.T) {
	panicking := importerFunc(func(string) (*types.Package, error) {
		panic("internal error in importing \"example.com/m/a\" (unsupported version: 3); please report an issue")
	})
	_, err := importExport(panicking, "example.com/m/a")
	if err == nil || !strings.Contains(err.Error(), "rebuild the helper inputs.goHelperPath names with the project's Go") {
		t.Fatalf("got %v", err)
	}
	failing := importerFunc(func(string) (*types.Package, error) {
		panic("export data version 3 is greater than maximum supported version 2")
	})
	if _, err := importExport(failing, "example.com/m/b"); err == nil || !strings.Contains(err.Error(), "older than the Go") {
		t.Fatalf("got %v", err)
	}
}
