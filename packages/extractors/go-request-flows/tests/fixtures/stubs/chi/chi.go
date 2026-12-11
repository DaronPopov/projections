// Package chi is a synthetic stand-in for github.com/go-chi/chi/v5.
package chi

import "net/http"

// Router routes requests.
type Router interface {
	http.Handler
	Use(middlewares ...func(http.Handler) http.Handler)
	With(middlewares ...func(http.Handler) http.Handler) Router
	Group(fn func(r Router)) Router
	Route(pattern string, fn func(r Router)) Router
	Mount(pattern string, h http.Handler)
	Handle(pattern string, h http.Handler)
	HandleFunc(pattern string, h http.HandlerFunc)
	Method(method, pattern string, h http.Handler)
	MethodFunc(method, pattern string, h http.HandlerFunc)
	Delete(pattern string, h http.HandlerFunc)
	Get(pattern string, h http.HandlerFunc)
	Patch(pattern string, h http.HandlerFunc)
	Post(pattern string, h http.HandlerFunc)
	Put(pattern string, h http.HandlerFunc)
}

// Mux is the router NewRouter makes.
type Mux struct{}

// NewRouter makes a router.
func NewRouter() *Mux { return &Mux{} }

func (m *Mux) ServeHTTP(http.ResponseWriter, *http.Request)   {}
func (m *Mux) Use(...func(http.Handler) http.Handler)         {}
func (m *Mux) With(...func(http.Handler) http.Handler) Router { return m }
func (m *Mux) Group(fn func(r Router)) Router                 { fn(m); return m }
func (m *Mux) Route(pattern string, fn func(r Router)) Router { fn(m); return m }
func (m *Mux) Mount(string, http.Handler)                     {}
func (m *Mux) Handle(string, http.Handler)                    {}
func (m *Mux) HandleFunc(string, http.HandlerFunc)            {}
func (m *Mux) Method(string, string, http.Handler)            {}
func (m *Mux) MethodFunc(string, string, http.HandlerFunc)    {}
func (m *Mux) Delete(string, http.HandlerFunc)                {}
func (m *Mux) Get(string, http.HandlerFunc)                   {}
func (m *Mux) Patch(string, http.HandlerFunc)                 {}
func (m *Mux) Post(string, http.HandlerFunc)                  {}
func (m *Mux) Put(string, http.HandlerFunc)                   {}

// URLParam is a path parameter's value.
func URLParam(r *http.Request, key string) string { return r.PathValue(key) }
