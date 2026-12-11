// Package redis is a synthetic stand-in for github.com/redis/go-redis/v9.
package redis

import (
	"context"
	"time"
)

// Options configure a client.
type Options struct{ Addr string }

// Client talks to Redis.
type Client struct{}

// NewClient makes a client.
func NewClient(*Options) *Client { return &Client{} }

// StringCmd is a command's string result.
type StringCmd struct{}

// Result is the value.
func (*StringCmd) Result() (string, error) { return "", nil }

// StatusCmd is a command's status.
type StatusCmd struct{}

// Err is the error.
func (*StatusCmd) Err() error { return nil }

// Get reads a key.
func (*Client) Get(context.Context, string) *StringCmd { return &StringCmd{} }

// Set writes a key.
func (*Client) Set(context.Context, string, any, time.Duration) *StatusCmd { return &StatusCmd{} }
