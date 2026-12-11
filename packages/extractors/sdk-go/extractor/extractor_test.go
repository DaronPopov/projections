package extractor

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
)

// The same digests the TypeScript and Rust SDKs' tests expect (packages/sdk/test/extractor.test.ts).
const cartDigest = "sha256:02c585f6060308c569e5b1258bb4fa5198e1dc491f9424f3687c5d58b2a8d8d9"

func cart(t *testing.T) Basis {
	t.Helper()
	basis, err := NewBasis(map[string]any{"input": "class Cart {}", "prompt": "Summarize.", "model": "fake-summarizer@1"})
	if err != nil {
		t.Fatal(err)
	}
	return basis
}

func TestABasisHashesItsPartsAndKeepsTheModelVerbatim(t *testing.T) {
	want := Basis{
		"input":  "sha256:b6a57a5700a3228e12314dc29a611932d30a15d9a470859b7fa27d071bb07c8d",
		"prompt": "sha256:af639d92c6b7997ae8f55fee998ce444d8077f9bface7147a210656046b058ab",
		"model":  "fake-summarizer@1",
	}
	if got := cart(t); !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	if got := BasisDigest(cart(t)); got != cartDigest {
		t.Fatalf("digest %s, want %s", got, cartDigest)
	}
	context, err := NewBasis(map[string]any{"context": map[string]any{"files": []string{"a", "b"}}})
	if err != nil || context["context"] != "sha256:91ebe95a33b44a953051c279ae1082f32291926c51001f2d3d8db846ef56ba97" {
		t.Fatalf("a non-string part hashes as canonical JSON: %v, %v", context, err)
	}
	hashed, err := NewBasis(map[string]any{"model": "m@2"}, Verbatim())
	if err != nil || hashed["model"] != "sha256:3af2c7166bce4d6b5bda3829309bfb57442fe71514c2305ea005b8e9d141a379" {
		t.Fatalf("Verbatim() hashes every part: %v, %v", hashed, err)
	}
}

func TestABasisChecksItsLimits(t *testing.T) {
	many := map[string]any{}
	for n := range MaxBasisParts + 1 {
		many[fmt.Sprintf("p%d", n)] = "x"
	}
	for _, parts := range []map[string]any{
		{},
		many,
		{"9lives": "x"},
		{"model": strings.Repeat("x", MaxBasisPartBytes+1)},
		{"model": 1},
		{"input": math.Inf(1)},
	} {
		if _, err := NewBasis(parts); err == nil {
			t.Errorf("NewBasis accepted %v", parts)
		}
	}
}

func TestCanonicalJSONIsRFC8785(t *testing.T) {
	value := map[string]any{
		"b": []any{1, 2.5, math.Copysign(0, -1), "é\u2028<\x01"},
		"a": nil,
		"é": true,
		"z": map[string]any{"y": 1e21, "x": 1e-7, "w": 0.000001, "v": json.Number("100")},
		"😀": 1,
		"～": 2,
	}
	got, err := CanonicalJSON(value)
	want := `{"a":null,"b":[1,2.5,0,"é` + "\u2028" + `<\u0001"],"z":{"v":100,"w":0.000001,"x":1e-7,"y":1e+21},"é":true,"😀":1,"～":2}`
	if err != nil || string(got) != want {
		t.Fatalf("got %s (%v), want %s", got, err, want)
	}
	if _, err := CanonicalJSON(math.NaN()); err == nil {
		t.Fatal("NaN has no JSON")
	}
}

func TestIDsSortInUTF16CodeUnitOrder(t *testing.T) {
	ids := []string{"～", "😀", "b", "a", "ab", ""}
	slices.SortFunc(ids, CompareUTF16)
	if want := []string{"", "a", "ab", "b", "😀", "～"}; !slices.Equal(ids, want) {
		t.Fatalf("got %q, want %q", ids, want)
	}
	if CompareUTF16("😀", "😁") >= 0 || CompareUTF16("😁", "😀") <= 0 || CompareUTF16("😀", "😀") != 0 {
		t.Fatal("characters above U+FFFF keep their order")
	}
}

func TestGenerationsReuseAStoredValueByDeclaredPathAndBasis(t *testing.T) {
	file := filepath.Join(t.TempDir(), "generations.jsonl")
	lines := []string{
		`{"path":"/data/summary","basis":"` + cartDigest + `","value":"Holds a cart."}`,
		"not json",
		`{"path":"/data/title","basis":"` + cartDigest + `","value":{"short":"Cart"}}`,
		"",
	}
	if err := os.WriteFile(file, []byte(strings.Join(lines, "\n")), 0o600); err != nil {
		t.Fatal(err)
	}
	store := LoadGenerations(&Request{Generations: &GenerationSnapshot{File: file}})
	if store.Len() != 2 {
		t.Fatalf("%d values, want 2", store.Len())
	}
	if value, ok := store.Get("/data/title", cart(t)); !ok || string(value) != `{"short":"Cart"}` {
		t.Fatalf("got %s, %v", value, ok)
	}
	if _, ok := store.Get("/data/other", cart(t)); ok {
		t.Fatal("another path with the same basis is another value")
	}
	calls := 0
	produce := func() (string, error) {
		calls++
		return "Fresh.", nil
	}
	if value, _ := Generate(store, "/data/summary", cart(t), produce); value != "Holds a cart." {
		t.Fatalf("got %q", value)
	}
	bag, _ := NewBasis(map[string]any{"input": "class Bag {}"})
	if value, _ := Generate(store, "/data/summary", bag, produce); value != "Fresh." || calls != 1 {
		t.Fatalf("got %q after %d calls", value, calls)
	}
}

func TestWithoutASnapshotEveryValueIsGenerated(t *testing.T) {
	missing := filepath.Join(t.TempDir(), "missing.jsonl")
	for _, request := range []*Request{nil, {}, {Generations: &GenerationSnapshot{File: missing}}} {
		store := LoadGenerations(request)
		value, err := Generate(store, "/data/summary", cart(t), func() (string, error) { return "New.", nil })
		if store.Len() != 0 || value != "New." || err != nil {
			t.Fatalf("got %d values, %q, %v", store.Len(), value, err)
		}
	}
}

func TestAnExtractionFillsInTheProtocolAndSortsItsItems(t *testing.T) {
	var out bytes.Buffer
	_, err := Write(&out, Extraction{
		Entities: []Entity{
			{ID: "b", Kind: "k", Label: "B <b>", Evidence: []Evidence{{Kind: "file", Source: "b.go", Location: &Location{Line: 3}}}},
			{ID: "a", Kind: "k", Label: "A", Confidence: Derived},
		},
		Relationships: []Relationship{{ID: "uses:a>b", Kind: "uses", From: "a", To: "b"}},
	})
	want := `{"protocolVersion":0,"schema":"graph/v0","entities":[{"id":"a","kind":"k","label":"A","confidence":"derived"},` +
		`{"id":"b","kind":"k","label":"B <b>","evidence":[{"kind":"file","source":"b.go","location":{"line":3}}]}],` +
		`"relationships":[{"id":"uses:a>b","kind":"uses","from":"a","to":"b"}]}`
	if err != nil || out.String() != want {
		t.Fatalf("got %s (%v), want %s", out.String(), err, want)
	}
	var empty bytes.Buffer
	if _, err := Write(&empty, Extraction{}); err != nil || empty.String() != `{"protocolVersion":0,"schema":"graph/v0","entities":[],"relationships":[]}` {
		t.Fatalf("an empty extraction: %s (%v)", empty.String(), err)
	}
}

func TestAnExtractionNamesTheItemWhoseValueJSONCantHold(t *testing.T) {
	var out bytes.Buffer
	_, err := Write(&out, Extraction{Entities: []Entity{{ID: "a", Kind: "k", Data: map[string]any{"ms": math.Inf(1)}}}})
	if err == nil || !strings.HasPrefix(err.Error(), `The item "a" holds a value JSON can't represent`) || out.Len() != 0 {
		t.Fatalf("got %v, wrote %q", err, out.String())
	}
}

func TestNormalizeLeavesItsArgumentAlone(t *testing.T) {
	given := Extraction{Entities: []Entity{{ID: "b", Kind: "k"}, {ID: "a", Kind: "k"}}}
	normalized, err := Normalize(given)
	if err != nil || given.Entities[0].ID != "b" || normalized.Entities[0].ID != "a" || normalized.Schema != DefaultSchema {
		t.Fatalf("got %+v from %+v (%v)", normalized, given, err)
	}
}

func TestARequestDecodesItsInputs(t *testing.T) {
	request, err := ReadRequest(strings.NewReader(`{"protocolVersion":0,"projection":{"id":"flags","definition":` +
		`{"id":"flags","inputs":{"file":"flags.yaml","depth":2}}},"repository":{"mode":"in-place","root":"/repo",` +
		`"revision":{"kind":"working-tree","ref":"WORKTREE","commit":"","dirty":true}},"capabilities":{"trusted":false,"network":false}}`))
	if err != nil {
		t.Fatal(err)
	}
	var inputs struct {
		File  string `json:"file"`
		Depth int    `json:"depth"`
	}
	if err := request.DecodeInputs(&inputs); err != nil || inputs.File != "flags.yaml" || inputs.Depth != 2 {
		t.Fatalf("got %+v (%v)", inputs, err)
	}
	if _, err := ReadRequest(strings.NewReader(`{"protocolVersion":0,"repository":{"root":1}}`)); err == nil ||
		!strings.HasPrefix(err.Error(), "The extractor request on stdin doesn't match the protocol: ") {
		t.Fatalf("a request of the wrong shape: %v", err)
	}
}

// Files lists the revision the way it is given: what Git lists in a checkout, everything in a copy without .git.
func TestFilesListsACheckoutTheWayGitDoesAndACopyWhole(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("no git")
	}
	base := t.TempDir()
	write := func(root string, files map[string]string) {
		for name, text := range files {
			path := filepath.Join(root, filepath.FromSlash(name))
			if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(path, []byte(text), 0o600); err != nil {
				t.Fatal(err)
			}
		}
	}
	checkout := filepath.Join(base, "checkout")
	tracked := map[string]string{
		".gitignore":                "node_modules/\n*.log\n",
		"a.txt":                     "a",
		"src/b.go":                  "b",
		"gone.txt":                  "x",
		"packages/app/package.json": "{}",
	}
	write(checkout, tracked)
	git := func(args ...string) {
		command := exec.Command("git", append([]string{"-c", "user.name=t", "-c", "user.email=t@example.com",
			"-c", "commit.gpgsign=false", "-c", "core.fsmonitor=false"}, args...)...)
		command.Dir = checkout
		if output, err := command.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, output)
		}
	}
	git("init", "-q")
	git("add", "-A")
	git("commit", "-qm", "one")
	if err := os.Remove(filepath.Join(checkout, "gone.txt")); err != nil {
		t.Fatal(err)
	}
	write(checkout, map[string]string{"c.txt": "untracked", "node_modules/x/index.js": "installed", "debug.log": "ignored"})
	// A materialized copy holds the revision's files and nothing else, without .git.
	copied := filepath.Join(base, "copy")
	delete(tracked, "gone.txt")
	tracked["c.txt"] = "untracked"
	write(copied, tracked)
	list := filepath.Join(base, "files.json")
	if err := os.WriteFile(list, []byte(`["a.txt","src/b.go"]`), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, listing := range []struct {
		repository Repository
		want       []string
	}{
		// The runner's list of the revision's own files, taken before any prepare step, is what Files lists in every
		// mode, with the declared build outputs.
		{Repository{Mode: "in-place", Root: checkout, Files: &FileList{File: list}}, []string{"a.txt", "src/b.go"}},
		{Repository{Mode: "materialized", Root: copied, Files: &FileList{File: list}, BuildOutputs: []string{"dist/out.js"}},
			[]string{"a.txt", "dist/out.js", "src/b.go"}},
		{Repository{Mode: "in-place", Root: checkout}, []string{".gitignore", "a.txt", "c.txt", "packages/app/package.json", "src/b.go"}},
		{Repository{Mode: "workspace", Root: checkout, Project: "packages/app"}, []string{"package.json"}},
		// A revision from before the project existed has none of its files.
		{Repository{Mode: "in-place", Root: checkout, Project: "packages/later"}, []string{}},
		{Repository{Mode: "materialized", Root: copied, Project: "packages/app"}, []string{"package.json"}},
		{Repository{Mode: "in-place", Root: checkout, Scope: []string{"src", "a.txt"}}, []string{"a.txt", "src/b.go"}},
		{Repository{Mode: "materialized", Root: copied}, []string{".gitignore", "a.txt", "c.txt", "packages/app/package.json", "src/b.go"}},
	} {
		request := &Request{Repository: listing.repository}
		if got, err := request.Files(); err != nil || !slices.Equal(got, listing.want) {
			t.Errorf("%+v: got %q (%v), want %q", listing.repository, got, err, listing.want)
		}
	}
}

func TestCanonicalJSONIsWhatEncodingJSONWrites(t *testing.T) {
	for _, check := range []struct {
		value any
		want  string
	}{
		{float32(0.1), "0.1"},
		{struct{ F float32 }{0.1}, `{"F":0.1}`},
		{[]any(nil), "null"},
		{map[string]any(nil), "null"},
		{map[string]any{"a": []any(nil), "b": []any{}}, `{"a":null,"b":[]}`},
	} {
		if got, err := CanonicalJSON(check.value); err != nil || string(got) != check.want {
			t.Errorf("%#v: got %s (%v), want %s", check.value, got, err, check.want)
		}
	}
	for _, number := range []json.Number{"NaN", "Infinity", "-Inf"} {
		if got, err := CanonicalJSON(number); err == nil {
			t.Errorf("%s is no JSON number, but gave %s", number, got)
		}
	}
	empty, _ := NewBasis(map[string]any{"input": []any{}})
	none, _ := NewBasis(map[string]any{"input": []any(nil)})
	if BasisDigest(empty) == BasisDigest(none) {
		t.Fatal("an empty list and null are different inputs")
	}
}

func TestNumbersKeepTheirPrecision(t *testing.T) {
	request, err := ReadRequest(strings.NewReader(`{"protocolVersion":0,"projection":{"id":"p","definition":` +
		`{"id":"p","inputs":{"big":9007199254740993}}},"repository":{"mode":"in-place","root":"/repo",` +
		`"revision":{"kind":"working-tree","ref":"WORKTREE","commit":"","dirty":true}},"capabilities":{"trusted":false,"network":false},` +
		`"upstream":{"u":{"protocolVersion":0,"schema":"graph/v0","entities":[{"id":"a","kind":"k","label":"A",` +
		`"data":{"n":9007199254740993}}],"relationships":[],"metadata":{"n":9007199254740993}}}}`))
	if err != nil {
		t.Fatal(err)
	}
	var inputs struct {
		Big int64 `json:"big"`
	}
	if err := request.DecodeInputs(&inputs); err != nil || inputs.Big != 9007199254740993 {
		t.Fatalf("inputs: %d (%v)", inputs.Big, err)
	}
	var out bytes.Buffer
	if _, err := Write(&out, request.Upstream["u"]); err != nil {
		t.Fatal(err)
	}
	want := `{"protocolVersion":0,"schema":"graph/v0","entities":[{"id":"a","kind":"k","label":"A","data":{"n":9007199254740993}}],` +
		`"relationships":[],"metadata":{"n":9007199254740993}}`
	if out.String() != want {
		t.Fatalf("got %s, want %s", out.String(), want)
	}
}

func TestPartsJoinRunsIntoALabel(t *testing.T) {
	label, format, parts := Parts(LabelPart{"GET", Text}, LabelPart{" ", Text}, LabelPart{"/users", Code}, LabelPart{"", Code})
	if label != "GET /users" || format != "" || len(parts) != 2 || parts[0] != (LabelPart{"GET ", Text}) || parts[1] != (LabelPart{"/users", Code}) {
		t.Errorf("got %q %q %v", label, format, parts)
	}
	label, format, parts = Parts(LabelPart{"Every ", Text}, LabelPart{"6 h", Text})
	if label != "Every 6 h" || format != Text || parts != nil {
		t.Errorf("got %q %q %v", label, format, parts)
	}
	if label, format, parts = Parts(); label != "" || format != "" || parts != nil {
		t.Errorf("got %q %q %v", label, format, parts)
	}
}
