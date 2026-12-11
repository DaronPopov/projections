// Package fiber is a synthetic stand-in for github.com/gofiber/fiber/v3.
package fiber

// Ctx is a request's context.
type Ctx interface{ Path() string }

// Handler handles a request.
type Handler = func(Ctx) error

// Router registers routes.
type Router interface {
	Get(path string, handler any, handlers ...any) Router
}

// App is the router.
type App struct{}

// New makes an app.
func New() *App { return &App{} }

func (a *App) Get(string, any, ...any) Router  { return a }
func (a *App) Post(string, any, ...any) Router { return a }
