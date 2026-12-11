package extractor

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"slices"
	"strings"
	"sync"
)

// Extraction is what an extractor writes: one aspect of the code at one revision. Its JSON always carries the
// protocol's version, which is why it has no field for it, and DefaultSchema when Schema is empty. Build one, then
// write it with [Result] or [Write], which check it and sort its items in the Engine's order.
type Extraction struct {
	// Schema is the domain schema, such as graph/v0 or architecture/v0; empty means DefaultSchema.
	Schema string
	// Entities are the extraction's entities, in any order.
	Entities []Entity
	// Relationships are the extraction's relationships, in any order.
	Relationships []Relationship
	// Vocabularies are typed conventions the extraction follows over its schema, such as dependency-injection/v0.
	Vocabularies []string
	// Volatile declares data that may vary between runs at the same revision, and how much.
	Volatile []Volatile
	// MissingInputs are declared inputs (files, folders or globs) the examined revision doesn't have.
	MissingInputs []string
	// Presence is whether the projection's subject exists at the revision; empty is unknown. [Request.Finish]
	// fills it in from the subject checks.
	Presence Presence
	// Metadata is data about the extraction as a whole.
	Metadata map[string]any
	// Warnings are what the extractor reported about the revision without failing ([Request.Warn]), written beside
	// the extraction; the runner takes them off before it reads it. [Request.Finish] fills them in.
	Warnings []Diagnostic
}

// Entity is one thing an extraction describes.
type Entity struct {
	// ID identifies the entity across revisions; entities and relationships share one set of IDs.
	ID string `json:"id"`
	// Kind is what the entity is, such as package, service or flag; renderers and comparators key on it.
	Kind string `json:"kind"`
	// Label is the entity's name as people read it.
	Label string `json:"label"`
	// LabelFormat says what the whole label is, [Code] or [Text]; empty is the default its kind has in a declared
	// vocabulary, else code.
	LabelFormat LabelFormat `json:"labelFormat,omitempty"`
	// LabelParts is the label as runs of code and text, for a label that mixes them; their texts joined must equal
	// Label. [Parts] builds both.
	LabelParts []LabelPart `json:"labelParts,omitempty"`
	// Data is what the renderer shows, as JSON.
	Data map[string]any `json:"data,omitempty"`
	// PreviousIDs are IDs the entity had in earlier revisions, so a rename isn't a removal and an addition.
	PreviousIDs []string `json:"previousIds,omitempty"`
	// Evidence is where the entity was found.
	Evidence []Evidence `json:"evidence,omitempty"`
	// Confidence is how the entity is known.
	Confidence Confidence `json:"confidence,omitempty"`
}

// Relationship is a directed link between two entities, by their IDs.
type Relationship struct {
	// ID identifies the relationship across revisions; entities and relationships share one set of IDs.
	ID string `json:"id"`
	// Kind is what the link is, such as depends-on or contains.
	Kind string `json:"kind"`
	// From is the ID of the entity the link starts at.
	From string `json:"from"`
	// To is the ID of the entity the link ends at.
	To string `json:"to"`
	// Label is the link's name as people read it, if it has one.
	Label string `json:"label,omitempty"`
	// LabelFormat says what the whole label is, as an entity's does.
	LabelFormat LabelFormat `json:"labelFormat,omitempty"`
	// LabelParts is the label as runs, as an entity's is; only with a Label.
	LabelParts []LabelPart `json:"labelParts,omitempty"`
	// Data is what the renderer shows, as JSON.
	Data map[string]any `json:"data,omitempty"`
	// PreviousIDs are IDs the relationship had in earlier revisions.
	PreviousIDs []string `json:"previousIds,omitempty"`
	// Evidence is where the relationship was found.
	Evidence []Evidence `json:"evidence,omitempty"`
	// Confidence is how the relationship is known.
	Confidence Confidence `json:"confidence,omitempty"`
}

// Evidence is where an item was found: a file and, optionally, a place in it.
type Evidence struct {
	// Kind is what the source is, such as file.
	Kind string `json:"kind"`
	// Source is the file or other source, relative to the project for a file.
	Source string `json:"source"`
	// Location is the place in the source, if known.
	Location *Location `json:"location,omitempty"`
}

// Location is a place in a source: a 1-based line and, optionally, column.
type Location struct {
	// Line is the 1-based line.
	Line int `json:"line"`
	// Column is the 1-based column, or 0 for none.
	Column int `json:"column,omitempty"`
}

// LabelFormat is what a label, or a run of one, is.
type LabelFormat string

// The formats a label or a run may have.
const (
	// Code is an identifier, a path, a route or a package ID, set in the code font. A label that declares no format
	// is code.
	Code LabelFormat = "code"
	// Text is words people wrote, such as a display name, a task name or a schedule, set in the UI font.
	Text LabelFormat = "text"
)

// LabelPart is one run of a label in one format.
type LabelPart struct {
	// Text is the run's text; never empty.
	Text string `json:"text"`
	// Format is what the run is.
	Format LabelFormat `json:"format"`
}

// Parts joins runs of code and text into a label and its parts: empty runs are dropped and neighbours in one format
// joined. A label of one format comes back as that format with no parts, and an empty one as neither.
func Parts(runs ...LabelPart) (label string, format LabelFormat, parts []LabelPart) {
	for _, run := range runs {
		if run.Text == "" {
			continue
		}
		label += run.Text
		if last := len(parts) - 1; last >= 0 && parts[last].Format == run.Format {
			parts[last].Text += run.Text
		} else {
			parts = append(parts, run)
		}
	}
	if len(parts) == 1 {
		return label, parts[0].Format, nil
	}
	return label, "", parts
}

// Confidence is how an item is known.
type Confidence string

// The confidences an item may have.
const (
	// Authoritative is read from the source of truth, such as a compiler or a lockfile.
	Authoritative Confidence = "authoritative"
	// Derived is computed from authoritative facts.
	Derived Confidence = "derived"
	// Inferred is a heuristic guess, such as from naming conventions.
	Inferred Confidence = "inferred"
)

// Volatile declares a value, by its path under /data/, that may vary between runs at one revision.
type Volatile struct {
	// Collection is entities (the default, when empty) or relationships.
	Collection string `json:"collection,omitempty"`
	// Kinds are the kinds it applies to; nil for every kind.
	Kinds []string `json:"kinds,omitempty"`
	// Path is a JSON pointer under /data/; a * segment matches any key or index.
	Path string `json:"path"`
	// Tolerance is how much a number may vary; nil for any difference.
	Tolerance *Tolerance `json:"tolerance,omitempty"`
	// Generated marks a generated value, judged by its Basis rather than its wording.
	Generated bool `json:"generated,omitempty"`
	// Basis is a pointer under /data/ into the same item naming the generated value's basis; see [NewBasis].
	Basis string `json:"basis,omitempty"`
}

// Tolerance is how much a numeric value may vary: within when any bound it sets holds.
type Tolerance struct {
	// Absolute bounds |after - before|.
	Absolute *float64 `json:"absolute,omitempty"`
	// Relative bounds |after - before| by this fraction of the larger magnitude.
	Relative *float64 `json:"relative,omitempty"`
	// Spread is a pointer under /data/ to the spread the extractor recorded, such as a standard deviation.
	Spread string `json:"spread,omitempty"`
	// Factor scales the spread bound; nil for 1. It needs Spread.
	Factor *float64 `json:"factor,omitempty"`
}

// document is an extraction's JSON, field for field, in the protocol's order.
type document struct {
	ProtocolVersion int            `json:"protocolVersion"`
	Schema          string         `json:"schema"`
	Entities        []Entity       `json:"entities"`
	Relationships   []Relationship `json:"relationships"`
	Vocabularies    []string       `json:"vocabularies,omitempty"`
	Volatile        []Volatile     `json:"volatile,omitempty"`
	MissingInputs   []string       `json:"missingInputs,omitempty"`
	Presence        Presence       `json:"presence,omitempty"`
	Metadata        map[string]any `json:"metadata,omitempty"`
	Warnings        []Diagnostic   `json:"warnings,omitempty"`
}

func (e Extraction) document() document {
	schema := e.Schema
	if schema == "" {
		schema = DefaultSchema
	}
	entities, relationships := e.Entities, e.Relationships
	if entities == nil {
		entities = []Entity{}
	}
	if relationships == nil {
		relationships = []Relationship{}
	}
	return document{ProtocolVersion, schema, entities, relationships, e.Vocabularies, e.Volatile, e.MissingInputs, e.Presence, e.Metadata,
		e.Warnings}
}

// MarshalJSON writes the extraction as the protocol has it: protocolVersion and schema filled in, and entities and
// relationships as lists even when there are none. It neither checks nor sorts them; [Normalize] does.
func (e Extraction) MarshalJSON() ([]byte, error) {
	return marshal(e.document())
}

// UnmarshalJSON reads an extraction, such as an upstream one in a request, ignoring its protocolVersion.
// Numbers in its data and metadata are json.Number, so an integer beyond float64's precision is kept as written.
func (e *Extraction) UnmarshalJSON(text []byte) error {
	var d document
	if err := decodeNumbers(text, &d); err != nil {
		return err
	}
	*e = Extraction{d.Schema, d.Entities, d.Relationships, d.Vocabularies, d.Volatile, d.MissingInputs, d.Presence, d.Metadata,
		d.Warnings}
	return nil
}

// Normalize is the extraction Result writes, without writing it: Schema filled in and the items sorted by ID in the
// Engine's order (UTF-16 code units). It checks each item's basic shape (an ID, unique across entities and
// relationships; an entity's kind; a relationship's kind, from and to) and that Schema names a domain schema; the
// runner checks the rest. It doesn't change e.
func Normalize(e Extraction) (Extraction, error) {
	if e.Schema == "" {
		e.Schema = DefaultSchema
	}
	if !strings.Contains(e.Schema, "/") {
		return e, fmt.Errorf("schema must name a domain schema, such as %s, not %s", quoted(DefaultSchema), quoted(e.Schema))
	}
	e.Entities = slices.Clone(e.Entities)
	e.Relationships = slices.Clone(e.Relationships)
	for _, entity := range e.Entities {
		if entity.ID == "" {
			return e, errors.New(`An entity's id must be a nonempty string, not ""`)
		}
		if entity.Kind == "" {
			return e, fmt.Errorf("The entity %s needs kind, a string", quoted(entity.ID))
		}
	}
	for _, relationship := range e.Relationships {
		if relationship.ID == "" {
			return e, errors.New(`A relationship's id must be a nonempty string, not ""`)
		}
		for _, field := range [...]struct{ name, value string }{{"kind", relationship.Kind}, {"from", relationship.From}, {"to", relationship.To}} {
			if field.value == "" {
				return e, fmt.Errorf("The relationship %s needs %s, a string", quoted(relationship.ID), field.name)
			}
		}
	}
	slices.SortStableFunc(e.Entities, func(a, b Entity) int { return CompareUTF16(a.ID, b.ID) })
	slices.SortStableFunc(e.Relationships, func(a, b Relationship) int { return CompareUTF16(a.ID, b.ID) })
	seen := make(map[string]bool, len(e.Entities)+len(e.Relationships))
	ids := make([]string, 0, len(e.Entities)+len(e.Relationships))
	for _, entity := range e.Entities {
		ids = append(ids, entity.ID)
	}
	for _, relationship := range e.Relationships {
		ids = append(ids, relationship.ID)
	}
	for _, id := range ids {
		if seen[id] {
			return e, fmt.Errorf("Two items have the id %s; entities and relationships share one set of IDs", quoted(id))
		}
		seen[id] = true
	}
	return e, nil
}

// Write writes the normalized extraction to w as JSON, and returns it. A value JSON can't hold (a non-finite number,
// a channel) is an error naming its item.
func Write(w io.Writer, e Extraction) (Extraction, error) {
	normalized, err := Normalize(e)
	if err != nil {
		return normalized, err
	}
	for _, entity := range normalized.Entities {
		if _, err := marshal(entity); err != nil {
			return normalized, unrepresentable(quoted(entity.ID), err)
		}
	}
	for _, relationship := range normalized.Relationships {
		if _, err := marshal(relationship); err != nil {
			return normalized, unrepresentable(quoted(relationship.ID), err)
		}
	}
	text, err := normalized.MarshalJSON()
	if err != nil {
		return normalized, unrepresentable("", err)
	}
	if _, err := w.Write(text); err != nil {
		return normalized, fmt.Errorf("The extraction could not be written: %w", err)
	}
	return normalized, nil
}

func unrepresentable(item string, err error) error {
	holder := "The extraction"
	if item != "" {
		holder = "The item " + item
	}
	return fmt.Errorf("%s holds a value JSON can't represent (%w); use maps, slices, strings, finite numbers, "+
		"booleans and nil", holder, err)
}

var resultOnce sync.Mutex
var resultWritten bool

// Result writes the extraction to stdout and returns it as written: [Write] to os.Stdout. Call it once, with
// everything; a second call is an error.
func Result(e Extraction) (Extraction, error) {
	resultOnce.Lock()
	defer resultOnce.Unlock()
	if resultWritten {
		return e, errors.New("Result already wrote this extractor's extraction; call it once, with everything")
	}
	normalized, err := Write(os.Stdout, e)
	if err == nil {
		resultWritten = true
	}
	return normalized, err
}

// decodeNumbers decodes text into v as encoding/json does, but numbers in untyped values as json.Number.
func decodeNumbers(text []byte, v any) error {
	decoder := json.NewDecoder(bytes.NewReader(text))
	decoder.UseNumber()
	return decoder.Decode(v)
}

// marshal is v as JSON without encoding/json's HTML escaping, as JavaScript writes it.
func marshal(v any) ([]byte, error) {
	var buffer bytes.Buffer
	encoder := json.NewEncoder(&buffer)
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(v); err != nil {
		return nil, err
	}
	return bytes.TrimSuffix(buffer.Bytes(), []byte("\n")), nil
}
