// Package gorilla registers routes with gorilla/mux.
package gorilla

import (
	"net/http"

	"github.com/gorilla/mux"
)

// Router is the server's router.
func Router() *mux.Router {
	r := mux.NewRouter()
	r.HandleFunc("/products", list).Methods("GET")
	r.HandleFunc("/products", create).Methods("POST", "PUT")
	api := r.PathPrefix("/api").Subrouter()
	api.Use(auth)
	api.HandleFunc("/orders/{id}", order).Methods(http.MethodGet)
	r.Path("/health").Methods("GET").HandlerFunc(health)
	return r
}

func auth(next http.Handler) http.Handler { return next }

func list(http.ResponseWriter, *http.Request)   {}
func create(http.ResponseWriter, *http.Request) {}
func order(http.ResponseWriter, *http.Request)  {}
func health(http.ResponseWriter, *http.Request) {}
