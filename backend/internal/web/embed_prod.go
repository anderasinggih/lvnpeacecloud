//go:build embedweb

package web

import (
	"embed"
	"io/fs"
)

//go:embed all:dist
var distFS embed.FS

func EmbeddedFS() fs.FS {
	sub, err := fs.Sub(distFS, "dist")
	if err != nil {
		return nil
	}
	return sub
}
