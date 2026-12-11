// Package gin registers routes with gin.
package gin

import "github.com/gin-gonic/gin"

// Router is the server's router.
func Router() *gin.Engine {
	r := gin.Default()
	r.Use(gin.Logger())
	r.GET("/ping", ping)
	v1 := r.Group("/v1", authenticate)
	{
		v1.GET("/books", books)
		v1.POST("/books", rateLimit, createBook)
	}
	admin := v1.Group("/admin")
	admin.DELETE("/books/:id", deleteBook)
	extra(r)
	return r
}

func extra(r *gin.Engine) {
	r.Any("/proxy", proxy)
}

func authenticate(*gin.Context) {}
func rateLimit(*gin.Context)    {}
func ping(*gin.Context)         {}
func books(*gin.Context)        {}
func createBook(*gin.Context)   {}
func deleteBook(*gin.Context)   {}
func proxy(*gin.Context)        {}
