// Package reports builds the reports handler, cached or not.
package reports

import (
	"database/sql"
	"net/http"
)

type handler struct{ db *sql.DB }

// New builds the reports handler.
func New(db *sql.DB) (http.Handler, error) { return &handler{db: db}, nil }

func (h *handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	rows, err := h.db.QueryContext(r.Context(), "SELECT id FROM reports")
	if err == nil {
		rows.Close()
	}
}

type cached struct{ db *sql.DB }

// NewCached builds a reports handler that keeps what it served.
func NewCached(db *sql.DB) (http.Handler, error) { return &cached{db: db}, nil }

func (c *cached) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	c.db.ExecContext(r.Context(), "INSERT INTO served (path) VALUES ($1)", r.URL.Path)
}
