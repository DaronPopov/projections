// Command helper loads and type-checks Go packages for the Go extractors, using
// only the Go standard library and the go command of the examined project's own
// toolchain.
//
//	helper <mode> -dir <repository> [mode options...] [patterns...]
//
// Each mode turns the loaded program into one JSON document on stdout; add a
// mode by adding an entry to modes. Failures go to stderr and exit nonzero.
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"sort"
	"strings"
)

// mode turns the loaded program into its output; visit, when set, sees each
// matched package's syntax while it is loaded (see visitor), and options, when
// set, adds the mode's own flags.
type mode struct {
	run     func(*loaded) (any, error)
	visit   visitor
	options func(*flag.FlagSet)
}

// names is a flag given once per value.
type names []string

func (n *names) String() string         { return strings.Join(*n, ",") }
func (n *names) Set(value string) error { *n = append(*n, value); return nil }

// modes maps a mode argument to the mode that writes its output.
var modes = map[string]func() mode{
	"packages": func() mode { return mode{run: packagesMode} },
	"api":      func() mode { return mode{run: apiMode} },
	"flows":    flowsMode,
}

func fail(err error) { fmt.Fprintln(os.Stderr, err); os.Exit(1) }

func main() {
	names := make([]string, 0, len(modes))
	for name := range modes {
		names = append(names, name)
	}
	sort.Strings(names)
	if len(os.Args) < 2 || modes[os.Args[1]] == nil {
		fail(fmt.Errorf("usage: helper <%s> -dir <repository> [patterns...]", strings.Join(names, "|")))
	}
	mode := modes[os.Args[1]]()
	flags := flag.NewFlagSet(os.Args[1], flag.ExitOnError)
	dir := flags.String("dir", ".", "repository to type-check")
	if mode.options != nil {
		mode.options(flags)
	}
	flags.Parse(os.Args[2:])
	patterns := flags.Args()
	if len(patterns) == 0 {
		patterns = []string{"./..."}
	}
	program, err := load(*dir, patterns, mode.visit)
	if err != nil {
		fail(err)
	}
	output, err := mode.run(program)
	if err != nil {
		fail(err)
	}
	// Unescaped, `->` in relationship IDs and `<-chan` in signatures stay as written: no one reads this as HTML.
	encoder := json.NewEncoder(os.Stdout)
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(output); err != nil {
		fail(err)
	}
}

// packagesMode reports the matched packages and their package-scope names: a
// smoke test of loading and type checking that extractors can build on.
func packagesMode(program *loaded) (any, error) {
	type pkg struct {
		Path  string   `json:"path"`
		Names []string `json:"names"`
	}
	packages := []pkg{}
	for _, typed := range program.Packages {
		packages = append(packages, pkg{typed.Path(), typed.Scope().Names()})
	}
	sort.Slice(packages, func(i, j int) bool { return packages[i].Path < packages[j].Path })
	return map[string]any{"packages": packages}, nil
}
