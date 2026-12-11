package main

import (
	"reflect"
	"testing"
)

// A client call on this machine is drawn as the generic system, never as the outside host its package names elsewhere.
func TestNamedLoopbackHostsAreNeverOutsideServices(t *testing.T) {
	f := &flows{}
	for _, c := range []struct {
		name string
		own  []string
		pkg  map[string]bool
		want []string
	}{
		{"own loopback, package names an outside host", []string{"127.0.0.1"}, map[string]bool{"127.0.0.1": true, "warmer.example.com": true}, []string{outboundHTTP}},
		{"own loopback, package names only that outside host", []string{"localhost"}, map[string]bool{"warmer.example.com": true}, []string{outboundHTTP}},
		{"no own host, package names only loopback", nil, map[string]bool{"::1": true}, []string{outboundHTTP}},
		{"own loopback and outside hosts", []string{"api.example.com", "127.0.0.1"}, nil, []string{"api.example.com"}},
		{"no own host, package names one outside host", nil, map[string]bool{"api.example.com": true}, []string{"api.example.com"}},
	} {
		if got := f.named(c.own, c.pkg, outboundHTTP); !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s: named = %v, want %v", c.name, got, c.want)
		}
	}
}

// Hostnames are case-insensitive, and a trailing dot names the same host: each of these is this machine.
func TestLoopbackHostsIgnoreCaseAndATrailingDot(t *testing.T) {
	for _, host := range []string{"localhost", "LOCALHOST", "localhost.", "Api.LocalHost", "127.0.0.1", "::1"} {
		if !loopback(host) {
			t.Errorf("loopback(%q) = false, want true", host)
		}
	}
	for _, host := range []string{"localhost.example.com", "api.example.com", "example.localhost.com"} {
		if loopback(host) {
			t.Errorf("loopback(%q) = true, want false", host)
		}
	}
}
