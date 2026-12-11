// Package rollout is the service's own flag system, with no SDK: the extractor knows its check only from
// inputs.flagChecks.
package rollout

// Flags holds which flags are on.
type Flags struct{ on map[string]bool }

// Enabled reports whether the flag named key is on.
func (f *Flags) Enabled(key string) bool { return f.on[key] }
