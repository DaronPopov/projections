// Package notes serves notes, auditing every change.
package notes

import (
	"database/sql"
	"log"
	"net/http"
)

// Handler serves the notes API.
type Handler struct{ db *sql.DB }

// Register serves the notes API on mux.
func Register(mux *http.ServeMux, db *sql.DB) {
	h := &Handler{db: db}
	mux.HandleFunc("GET /notes", h.list)
	mux.HandleFunc("POST /notes", h.create)
	mux.HandleFunc("PUT /notes/{id}", h.update)
	mux.HandleFunc("DELETE /notes/{id}", h.remove)
}

func (h *Handler) list(w http.ResponseWriter, r *http.Request) {
	rows, err := h.db.QueryContext(r.Context(), "SELECT id, body FROM notes")
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	rows.Close()
}

func (h *Handler) create(w http.ResponseWriter, r *http.Request) {
	h.audit(r, "create")
}

func (h *Handler) update(w http.ResponseWriter, r *http.Request) {
	h.audit(r, "update")
}

func (h *Handler) remove(w http.ResponseWriter, r *http.Request) {
	h.audit(r, "remove")
}

// audit records a change to a note.
func (h *Handler) audit(r *http.Request, action string) {
	log.Printf("%s %s", action, r.PathValue("id"))
	h.db.ExecContext(r.Context(), "INSERT INTO audit (action, note) VALUES ($1, $2)", action, r.PathValue("id"))
}
