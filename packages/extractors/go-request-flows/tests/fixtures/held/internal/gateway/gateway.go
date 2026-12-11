// Package gateway dispatches to the handlers and functions it holds.
package gateway

import (
	"context"
	"net/http"
)

// Gateway records each request, then serves it with Reports.
type Gateway struct {
	Reports http.Handler
	Audit   func(ctx context.Context, event string) error
}

func (g *Gateway) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	_ = g.Audit(r.Context(), "hosted")
	g.Reports.ServeHTTP(w, r)
}
