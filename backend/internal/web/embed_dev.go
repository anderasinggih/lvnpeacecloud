//go:build !embedweb

package web

import "io/fs"

func EmbeddedFS() fs.FS {
	return nil
}
