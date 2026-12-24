package webdav

import "testing"

func TestIsMacMetadataFile(t *testing.T) {
	yes := []string{"/.DS_Store", "/Photos/.DS_Store", "/._photo.jpg", "/a/b/._test", "/.Spotlight-V100", "/.Trashes", "/Thumbs.db"}
	for _, p := range yes {
		if !isMacMetadataFile(p) {
			t.Fatalf("expected %q to be treated as mac metadata clutter", p)
		}
	}
	no := []string{"/", "/Photos", "/Photos/IMG_001.jpg", "/my.file.txt", "/.env.example"}
	for _, p := range no {
		if isMacMetadataFile(p) {
			t.Fatalf("expected %q NOT to be treated as metadata clutter", p)
		}
	}
}
