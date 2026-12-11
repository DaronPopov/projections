// Package memcache is the cache the server links: a sidecar on this machine, reached over HTTP.
package memcache

import (
	"io"
	"net/http"
)

// Cache reads through the sidecar.
type Cache struct{ client *http.Client }

// New makes a cache.
func New() *Cache { return &Cache{client: http.DefaultClient} }

// Get reads key from the sidecar.
func (c *Cache) Get(key string) string {
	response, err := c.client.Get("http://127.0.0.1:11211/" + key)
	if err != nil {
		return ""
	}
	defer response.Body.Close()
	body, _ := io.ReadAll(response.Body)
	return string(body)
}
