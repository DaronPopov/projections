// Package chi registers routes with chi.
package chi

import (
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
)

// Router is the server's router.
func Router() http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.RequestID)
	r.Get("/", index)
	r.Route("/accounts", func(r chi.Router) {
		r.Get("/", list)
		r.Route("/{id}", func(r chi.Router) {
			r.Get("/", get)
			r.Delete("/", remove)
		})
	})
	r.Group(func(r chi.Router) {
		r.Use(auth)
		r.Post("/admin", admin)
	})
	r.Mount("/reports", reports())
	r.Method("PATCH", "/settings", http.HandlerFunc(settings))
	return r
}

func reports() chi.Router {
	r := chi.NewRouter()
	r.Get("/daily", daily)
	return r
}

func auth(next http.Handler) http.Handler { return next }

func index(http.ResponseWriter, *http.Request)    {}
func list(http.ResponseWriter, *http.Request)     {}
func get(http.ResponseWriter, *http.Request)      {}
func remove(http.ResponseWriter, *http.Request)   {}
func admin(http.ResponseWriter, *http.Request)    {}
func daily(http.ResponseWriter, *http.Request)    {}
func settings(http.ResponseWriter, *http.Request) {}
