package main

// How a call uses a store, and which calls check a feature flag.

import (
	"go/types"
	"strings"
)

// The ways a flow uses a sink, each a relationship kind.
const (
	accessReads  = "reads"
	accessWrites = "writes"
	accessCalls  = "calls"
)

// stores are the sink kinds whose calls read or write: their clients' method names say which.
var stores = set(sinkDatabase, sinkCache, sinkSearch, sinkStorage, sinkQueue)

// writeVerbs and readVerbs start the names of the client methods that write and read (lowercase); a method named
// otherwise (Prepare, Begin, Where, Pipeline) only calls.
var (
	writeVerbs = []string{"exec", "insert", "create", "save", "update", "upsert", "delete", "del", "remove", "set",
		"put", "incr", "decr", "push", "lpush", "rpush", "sadd", "srem", "zadd", "zrem", "hset", "hdel", "hincr",
		"publish", "send", "produce", "write", "append", "expire", "copy", "batchwrite", "transactwrite", "store",
		"replace", "bulk", "index", "upload", "ack", "enqueue"}
	readVerbs = []string{"query", "get", "find", "first", "last", "take", "select", "scan", "count", "exists",
		"load", "read", "list", "fetch", "search", "pluck", "mget", "hget", "keys", "receive", "consume",
		"subscribe", "lrange", "zrange", "smembers", "sismember", "ttl", "head", "describe", "batchget",
		"transactget", "poll", "download", "aggregate", "distinct"}
)

// access says how a call to fn, a client of a sink of kind, uses it.
func access(kind string, fn *types.Func) string {
	if !stores[kind] {
		return accessCalls
	}
	name := strings.ToLower(fn.Name())
	for _, verb := range writeVerbs {
		if strings.HasPrefix(name, verb) {
			return accessWrites
		}
	}
	for _, verb := range readVerbs {
		if strings.HasPrefix(name, verb) {
			return accessReads
		}
	}
	return accessCalls
}

// flagRules are the feature flag SDKs whose checks gate code: the package and the methods that evaluate a flag.
var flagRules = []struct {
	prefix, provider string
	checks           func(name string) bool
}{
	{"github.com/launchdarkly/go-server-sdk", "LaunchDarkly", func(name string) bool { return strings.Contains(name, "Variation") }},
	{"gopkg.in/launchdarkly/go-server-sdk", "LaunchDarkly", func(name string) bool { return strings.Contains(name, "Variation") }},
	{"github.com/open-feature/go-sdk", "OpenFeature", func(name string) bool {
		return strings.HasSuffix(name, "Value") || strings.HasSuffix(name, "ValueDetails")
	}},
	{"github.com/Unleash/unleash-client-go", "Unleash", func(name string) bool { return name == "IsEnabled" || name == "GetVariant" }},
	{"github.com/growthbook/growthbook-golang", "GrowthBook", func(name string) bool {
		return name == "IsOn" || name == "IsOff" || name == "EvalFeature" || name == "GetFeatureValue"
	}},
	{"github.com/splitio/go-client", "Split", func(name string) bool { return strings.HasPrefix(name, "Treatment") }},
	{"github.com/configcat/go-sdk", "ConfigCat", func(name string) bool { return strings.HasPrefix(name, "Get") && strings.Contains(name, "Value") }},
	{"github.com/Flagsmith/flagsmith-go-client", "Flagsmith", func(name string) bool {
		return name == "IsFeatureEnabled" || name == "GetFeatureValue"
	}},
	{"github.com/posthog/posthog-go", "PostHog", func(name string) bool { return name == "IsFeatureEnabled" || name == "GetFeatureFlag" }},
}

// flagCheck says whether a call to fn evaluates a feature flag, and with which provider.
func flagCheck(fn *types.Func) (string, bool) {
	path := fn.Pkg().Path()
	for _, rule := range flagRules {
		if under(path, rule.prefix) && rule.checks(fn.Name()) {
			return rule.provider, true
		}
	}
	return "", false
}
