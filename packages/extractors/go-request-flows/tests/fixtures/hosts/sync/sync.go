// Package sync copies inventory from an outside API to a sidecar on this machine, in one handler.
package sync

import "net/http"

// Register serves the sync endpoint on mux.
func Register(mux *http.ServeMux) {
	mux.HandleFunc("POST /sync", syncInventory)
}

// syncInventory calls two hosts: each call reaches the host its own URL names.
func syncInventory(w http.ResponseWriter, r *http.Request) {
	resp, err := http.Get("https://inventory.example.com/items")
	if err != nil {
		return
	}
	defer resp.Body.Close()
	http.Post("http://localhost:9000/cache", "application/json", resp.Body)
}
