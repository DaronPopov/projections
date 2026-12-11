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
	// Routes built across statements: each call changes the route it's called on.
	carts := r.Path("/carts")
	carts.Methods("GET")
	carts.HandlerFunc(cart)
	checkout := r.HandleFunc("/checkout", pay)
	checkout.Methods("POST")
	return r
}

func auth(next http.Handler) http.Handler { return next }

func list(http.ResponseWriter, *http.Request)   {}
func create(http.ResponseWriter, *http.Request) {}
func order(http.ResponseWriter, *http.Request)  {}
func health(http.ResponseWriter, *http.Request) {}
func cart(http.ResponseWriter, *http.Request)   {}
func pay(http.ResponseWriter, *http.Request)    {}
