// Package openfeature is a synthetic stand-in for github.com/open-feature/go-sdk/openfeature.
package openfeature

import "context"

// EvaluationContext describes who a flag is evaluated for.
type EvaluationContext struct{}

// Client evaluates flags.
type Client struct{}

// NewClient makes a client.
func NewClient(string) *Client { return &Client{} }

// BooleanValue evaluates a boolean flag.
func (*Client) BooleanValue(context.Context, string, bool, EvaluationContext) (bool, error) {
	return false, nil
}

// StringValue evaluates a string flag, with a fallback value.
func (*Client) StringValue(ctx context.Context, flag string, defaultValue string, evalCtx EvaluationContext) (string, error) {
	return defaultValue, nil
}
