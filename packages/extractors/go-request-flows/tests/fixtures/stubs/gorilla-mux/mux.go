// Package mux is a synthetic stand-in for github.com/gorilla/mux.
package mux

import "net/http"

// Router routes requests.
type Router struct{}

// Route is one route being built.
type Route struct{}

// MiddlewareFunc wraps a handler.
type MiddlewareFunc func(http.Handler) http.Handler

// NewRouter makes a router.
func NewRouter() *Router { return &Router{} }

func (*Router) ServeHTTP(http.ResponseWriter, *http.Request)                       {}
func (*Router) HandleFunc(string, func(http.ResponseWriter, *http.Request)) *Route { return &Route{} }
func (*Router) Handle(string, http.Handler) *Route                                 { return &Route{} }
func (*Router) Path(string) *Route                                                 { return &Route{} }
func (*Router) PathPrefix(string) *Route                                           { return &Route{} }
func (*Router) Methods(...string) *Route                                           { return &Route{} }
func (*Router) Use(...MiddlewareFunc)                                              {}
func (*Route) Methods(...string) *Route                                            { return &Route{} }
func (*Route) Path(string) *Route                                                  { return &Route{} }
func (*Route) Name(string) *Route                                                  { return &Route{} }
func (*Route) Handler(http.Handler) *Route                                         { return &Route{} }
func (*Route) HandlerFunc(func(http.ResponseWriter, *http.Request)) *Route         { return &Route{} }
func (*Route) Subrouter() *Router                                                  { return &Router{} }
