// Package resty is a synthetic stand-in for github.com/go-resty/resty/v2.
package resty

// Client sends requests.
type Client struct{}

// Request is one request being built.
type Request struct{}

// Response is a request's response.
type Response struct{}

// New makes a client.
func New() *Client { return &Client{} }

// R starts a request.
func (*Client) R() *Request { return &Request{} }

// Get sends the request to url.
func (*Request) Get(url string) (*Response, error) { return &Response{}, nil }
