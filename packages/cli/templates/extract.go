// Extractor for the "{{id}}" projection.
//
// Projections runs this program with a request on stdin and reads one
// extraction from stdout: the entities and relationships that matter in this
// codebase, as data. `projections help authoring` explains the whole loop.
//
// The starter describes each top-level directory and how many files it holds.
// Replace it with the facts this projection is about.
//
// Rules: read the examined revision only through request.Repository.Root, never
// the network or the clock, and sort what you emit, so the same revision always
// gives the same extraction. Give items IDs that stay stable when unrelated
// things change ("route:GET /orders", not a list position).
//
// This projection's project (the directory holding its definition) is
// request.Repository.Project in that root, empty for the repository's root.
// The definition's paths and inputs are relative to it; so are evidence paths.
package main

import (
	"encoding/json"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
)

type request struct {
	Repository struct {
		Mode    string `json:"mode"`
		Root    string `json:"root"`
		Project string `json:"project"`
	} `json:"repository"`
}

type evidence struct {
	Kind   string `json:"kind"`
	Source string `json:"source"`
}

type entity struct {
	ID       string         `json:"id"`
	Kind     string         `json:"kind"`
	Label    string         `json:"label"`
	Data     map[string]any `json:"data,omitempty"`
	Evidence []evidence     `json:"evidence,omitempty"`
}

type relationship struct {
	ID   string `json:"id"`
	Kind string `json:"kind"`
	From string `json:"from"`
	To   string `json:"to"`
}

type extraction struct {
	ProtocolVersion int            `json:"protocolVersion"`
	Schema          string         `json:"schema"`
	Entities        []entity       `json:"entities"`
	Relationships   []relationship `json:"relationships"`
}

func fail(err error) {
	os.Stderr.WriteString(err.Error() + "\n")
	os.Exit(1)
}

// files lists the revision's files under root, relative to it and
// /-separated. A copy of another commit ("materialized" mode) holds the
// revision's files and nothing else, and has no .git: every file under root is
// one. A checkout (the working tree, or a workspace) also holds ignored files
// such as installed dependencies, so its files are what Git lists there.
func files(mode, root string) ([]string, error) {
	var names []string
	if mode == "materialized" {
		err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
			if err != nil || entry.IsDir() {
				return err
			}
			name, err := filepath.Rel(root, path)
			names = append(names, filepath.ToSlash(name))
			return err
		})
		return names, err
	}
	git := exec.Command("git", "-c", "core.fsmonitor=false", "ls-files", "-z", "--cached", "--others", "--exclude-standard")
	git.Dir = root
	git.Stderr = os.Stderr
	output, err := git.Output()
	if err != nil {
		return nil, err
	}
	// A conflicted file is listed once per stage.
	seen := map[string]bool{}
	for _, name := range strings.Split(string(output), "\x00") {
		// A tracked file deleted from the working tree is listed too, and a nested repository as name/.
		// Only regular files and symlinks: not a tracked file replaced by a directory, nor a submodule.
		info, err := os.Lstat(filepath.Join(root, filepath.FromSlash(name)))
		if name != "" && !strings.HasSuffix(name, "/") && !seen[name] && err == nil && (info.Mode().IsRegular() || info.Mode()&fs.ModeSymlink != 0) {
			seen[name] = true
			names = append(names, name)
		}
	}
	return names, nil
}

func main() {
	var req request
	if err := json.NewDecoder(os.Stdin).Decode(&req); err != nil {
		fail(err)
	}
	// Listed from the repository's root, so a revision from before a nested project existed has no files in it.
	listed, err := files(req.Repository.Mode, req.Repository.Root)
	if err != nil {
		fail(err)
	}
	prefix := ""
	if req.Repository.Project != "" {
		prefix = req.Repository.Project + "/"
	}
	counts := map[string]int{}
	for _, path := range listed {
		file, inProject := strings.CutPrefix(path, prefix)
		if !inProject {
			continue
		}
		if directory, _, nested := strings.Cut(file, "/"); nested && !strings.HasPrefix(directory, ".") {
			counts[directory]++
		}
	}
	var names []string
	for name := range counts {
		names = append(names, name)
	}
	sort.Strings(names)
	result := extraction{ProtocolVersion: 0, Schema: "graph/v0", Entities: []entity{}, Relationships: []relationship{}}
	for _, name := range names {
		result.Entities = append(result.Entities, entity{
			ID:       "directory:" + name,
			Kind:     "directory",
			Label:    name,
			Data:     map[string]any{"files": counts[name]},
			Evidence: []evidence{{Kind: "file", Source: name}},
		})
	}
	if err := json.NewEncoder(os.Stdout).Encode(result); err != nil {
		fail(err)
	}
}
