package main

// Reading a dependency's export data, and what to do when it was written by a newer Go than the helper's.

import (
	"fmt"
	"go/types"
	"runtime"
	"strings"
)

// importExport imports path from its export data. The importer panics on export data newer than it reads, which a
// helper built with an older Go than the module's (inputs.goHelperPath) meets: that becomes an error saying so.
func importExport(from types.Importer, path string) (pkg *types.Package, err error) {
	defer func() {
		if recovered := recover(); recovered != nil {
			pkg, err = nil, exportDataError(path, fmt.Sprint(recovered))
		}
	}()
	pkg, err = from.Import(path)
	if err != nil {
		err = exportDataError(path, err.Error())
	}
	return pkg, err
}

// exportDataError explains a failure to read path's export data, and how to fix one from a newer Go than the helper's.
func exportDataError(path, problem string) error {
	if !strings.Contains(problem, "export data version") && !strings.Contains(problem, "unsupported version") {
		return fmt.Errorf("importing %s: %s", path, problem)
	}
	return fmt.Errorf("importing %s: %s.\nThe helper was built with %s, older than the Go that built the module's packages: "+
		"rebuild the helper inputs.goHelperPath names with the project's Go (cd helper && go build -o <destination> .), "+
		"or remove goHelperPath to run the shipped helper with the project's Go", path, problem, runtime.Version())
}
