// Package middleware is a synthetic stand-in for chi's middleware.
package middleware

import "net/http"

// Logger logs requests.
func Logger(next http.Handler) http.Handler { return next }

// RequestID tags requests.
func RequestID(next http.Handler) http.Handler { return next }
