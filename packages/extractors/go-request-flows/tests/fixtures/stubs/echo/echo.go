// Package echo is a synthetic stand-in for github.com/labstack/echo/v4.
package echo

// Context is a request's context.
type Context interface{ String(int, string) error }

// HandlerFunc handles a request.
type HandlerFunc func(Context) error

// MiddlewareFunc wraps a handler.
type MiddlewareFunc func(HandlerFunc) HandlerFunc

// Echo is the router.
type Echo struct{}

// Group is a group of routes under a prefix.
type Group struct{}

// Route is a registered route.
type Route struct{}

// New makes a router.
func New() *Echo { return &Echo{} }

func (*Echo) Use(...MiddlewareFunc)                                     {}
func (*Echo) Group(string, ...MiddlewareFunc) *Group                    { return &Group{} }
func (*Echo) GET(string, HandlerFunc, ...MiddlewareFunc) *Route         { return &Route{} }
func (*Echo) POST(string, HandlerFunc, ...MiddlewareFunc) *Route        { return &Route{} }
func (*Echo) Add(string, string, HandlerFunc, ...MiddlewareFunc) *Route { return &Route{} }
func (*Group) Use(...MiddlewareFunc)                                    {}
func (*Group) Group(string, ...MiddlewareFunc) *Group                   { return &Group{} }
func (*Group) GET(string, HandlerFunc, ...MiddlewareFunc) *Route        { return &Route{} }
func (*Group) PUT(string, HandlerFunc, ...MiddlewareFunc) *Route        { return &Route{} }
