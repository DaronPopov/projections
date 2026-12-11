package main

// Absorbing what a closure does into the function that writes or calls it.

// absorb adds what other does to what facts does.
func (facts *fnFacts) absorb(other *fnFacts) {
	for fn := range other.calls {
		facts.calls[fn] = true
	}
	for fn := range other.dynamic {
		facts.dynamic[fn] = true
	}
	for key := range other.sinks {
		facts.sinks[key] = true
		if facts.access[key] == nil {
			facts.access[key] = map[string]bool{}
		}
		for kind := range other.access[key] {
			facts.access[key][kind] = true
		}
		if facts.clients[key] == nil {
			facts.clients[key] = map[string]bool{}
		}
		for client := range other.clients[key] {
			facts.clients[key][client] = true
		}
	}
	for key, provider := range other.flags {
		facts.flags[key] = provider
	}
	// Its calls' constant arguments, so a flag key it passes to a wrapper gates facts (see propagateFlags); a
	// parameter of other's isn't one of facts'.
	for _, call := range other.args {
		absorbed := callArgs{callee: call.callee}
		for _, arg := range call.args {
			arg.param = -1
			absorbed.args = append(absorbed.args, arg)
		}
		facts.args = append(facts.args, absorbed)
	}
}
