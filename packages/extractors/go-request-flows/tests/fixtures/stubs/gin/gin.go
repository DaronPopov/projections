// Package gin is a synthetic stand-in for github.com/gin-gonic/gin.
package gin

// Context is a request's context.
type Context struct{}

// HandlerFunc handles a request.
type HandlerFunc func(*Context)

// IRoutes registers routes.
type IRoutes interface {
	Use(...HandlerFunc) IRoutes
	GET(string, ...HandlerFunc) IRoutes
	POST(string, ...HandlerFunc) IRoutes
}

// RouterGroup is a group of routes under a prefix.
type RouterGroup struct{}

// Engine is the router.
type Engine struct{ RouterGroup }

// New makes an engine.
func New() *Engine { return &Engine{} }

// Default makes an engine with the default middleware.
func Default() *Engine { return &Engine{} }

// Logger logs requests.
func Logger() HandlerFunc { return func(*Context) {} }

func (g *RouterGroup) Use(...HandlerFunc) IRoutes                    { return g }
func (g *RouterGroup) Group(string, ...HandlerFunc) *RouterGroup     { return g }
func (g *RouterGroup) GET(string, ...HandlerFunc) IRoutes            { return g }
func (g *RouterGroup) POST(string, ...HandlerFunc) IRoutes           { return g }
func (g *RouterGroup) DELETE(string, ...HandlerFunc) IRoutes         { return g }
func (g *RouterGroup) Any(string, ...HandlerFunc) IRoutes            { return g }
func (g *RouterGroup) Handle(string, string, ...HandlerFunc) IRoutes { return g }
