// Package checkout serves checkout, its new flow behind a flag.
package checkout

import (
	"net/http"

	"example.com/flags/features"
)

// Register serves checkout on mux.
func Register(mux *http.ServeMux) {
	mux.HandleFunc("POST /checkout", checkout)
}

func checkout(w http.ResponseWriter, r *http.Request) {
	if features.Enabled(r.Context(), "express-checkout") {
		w.WriteHeader(http.StatusAccepted)
		return
	}
	w.WriteHeader(http.StatusOK)
}
