package archive

import "testing"

func TestCleanArchivePath(t *testing.T) {
	valid := map[string]string{
		"docs/readme.md":   "docs/readme.md",
		"/nested/a/b.txt":  "nested/a/b.txt",
		"folder\\file.jpg": "folder/file.jpg",
	}
	for raw, want := range valid {
		got, ok := CleanArchivePath(raw)
		if !ok || got != want {
			t.Errorf("CleanArchivePath(%q) = (%q, %v), want (%q, true)", raw, got, ok, want)
		}
	}

	blocked := []string{
		"",
		"/",
		"__MACOSX/._file.txt",
		"folder/.DS_Store",
		"folder/._hidden",
	}
	for _, raw := range blocked {
		if got, ok := CleanArchivePath(raw); ok {
			t.Errorf("expected %q to be skipped/blocked, got %q", raw, got)
		}
	}
}

func TestIsExtractableAndStripExt(t *testing.T) {
	if !IsExtractable("backup.tar.gz") || !IsExtractable("photos.ZIP") || !IsExtractable("app.tgz") {
		t.Fatal("expected archive formats to be extractable")
	}
	if IsExtractable("photo.jpg") || IsExtractable("doc.pdf") {
		t.Fatal("expected non-archives to return false")
	}
	if got := StripArchiveExt("mysql-dump.tar.gz"); got != "mysql-dump" {
		t.Fatalf("StripArchiveExt mismatch: got %q", got)
	}
}
