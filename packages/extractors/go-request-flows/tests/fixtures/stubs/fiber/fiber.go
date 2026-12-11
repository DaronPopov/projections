// Package fiber is a synthetic stand-in for github.com/gofiber/fiber/v2.
package fiber

// Ctx is a request's context.
type Ctx struct{}

// Handler handles a request.
type Handler = func(*Ctx) error

// Router registers routes.
type Router interface {
	Use(args ...interface{}) Router
	Get(path string, handlers ...Handler) Router
	Post(path string, handlers ...Handler) Router
	Group(prefix string, handlers ...Handler) Router
	Route(prefix string, fn func(router Router), name ...string) Router
}

// App is the router.
type App struct{}

// Group is a group of routes under a prefix.
type Group struct{}

// New makes an app.
func New() *App { return &App{} }

func (a *App) Use(...interface{}) Router                      { return a }
func (a *App) Get(string, ...Handler) Router                  { return a }
func (a *App) Post(string, ...Handler) Router                 { return a }
func (a *App) Group(string, ...Handler) Router                { return &Group{} }
func (a *App) Route(string, func(Router), ...string) Router   { return a }
func (a *App) Mount(string, *App) *App                        { return a }
func (g *Group) Use(...interface{}) Router                    { return g }
func (g *Group) Get(string, ...Handler) Router                { return g }
func (g *Group) Post(string, ...Handler) Router               { return g }
func (g *Group) Group(string, ...Handler) Router              { return g }
func (g *Group) Route(string, func(Router), ...string) Router { return g }
