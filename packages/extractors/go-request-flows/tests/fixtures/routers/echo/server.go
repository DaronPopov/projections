// Package echo registers routes with echo.
package echo

import "github.com/labstack/echo/v4"

// Router is the server's router.
func Router() *echo.Echo {
	e := echo.New()
	e.Use(logger)
	e.GET("/", home)
	g := e.Group("/admin", requireAdmin)
	g.GET("/stats", stats)
	g.PUT("/config", config, audit)
	e.Add("PATCH", "/items/:id", patchItem)
	return e
}

func logger(next echo.HandlerFunc) echo.HandlerFunc       { return next }
func requireAdmin(next echo.HandlerFunc) echo.HandlerFunc { return next }
func audit(next echo.HandlerFunc) echo.HandlerFunc        { return next }

func home(echo.Context) error      { return nil }
func stats(echo.Context) error     { return nil }
func config(echo.Context) error    { return nil }
func patchItem(echo.Context) error { return nil }
