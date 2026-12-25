package db

import "testing"

func TestClassifyFileType(t *testing.T) {
	cases := []struct {
		mime string
		name string
		want string
	}{
		{"application/vnd.google-apps.folder", "Projects", "folder"},
		{"image/jpeg", "sunset.jpg", "image"},
		{"video/mp4", "drone.mp4", "video"},
		{"audio/mpeg", "podcast.mp3", "audio"},
		{"application/octet-stream", "voice.flac", "audio"},
		{"application/pdf", "invoice.pdf", "pdf"},
		{"text/plain", "syncer.go", "code"},
		{"application/octet-stream", "schema.sql", "code"},
		{"application/x-httpd-php", "index.php", "code"},
		{"application/x-shellscript", "deploy.sh", "code"},
		{"application/gzip", "backup.tar.gz", "archive"},
		{"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "budget.xlsx", "doc"},
		{"application/octet-stream", "unknown.bin", "other"},
	}
	for _, tc := range cases {
		if got := ClassifyFileType(tc.mime, tc.name); got != tc.want {
			t.Errorf("ClassifyFileType(%q, %q) = %q, want %q", tc.mime, tc.name, got, tc.want)
		}
	}
}

func TestSearchStrategy(t *testing.T) {
	mode, expr := SearchStrategy("invoice dec")
	if mode != "fulltext" || expr != "+invoice* +dec*" {
		t.Fatalf("unexpected fulltext strategy: mode=%q expr=%q", mode, expr)
	}

	mode, expr = SearchStrategy(".pdf")
	if mode != "like" || expr != "%.pdf%" {
		t.Fatalf("unexpected like strategy for extension: mode=%q expr=%q", mode, expr)
	}

	mode, expr = SearchStrategy("v2")
	if mode != "like" || expr != "%v2%" {
		t.Fatalf("unexpected like strategy for short token: mode=%q expr=%q", mode, expr)
	}
}

func TestSanitizeSort(t *testing.T) {
	cases := []struct {
		by, dir   string
		wantCol   string
		wantOrder string
	}{
		{"name", "asc", "f.name", "ASC"},
		{"modified", "desc", "f.modified_time", "DESC"},
		{"created", "desc", "f.created_time", "DESC"},
		{"size", "desc", "f.size", "DESC"},
		{"kind", "asc", "f.file_type", "ASC"},
		{"starred", "desc", "f.starred", "DESC"},
		{"unknown", "invalid", "f.name", "ASC"},
	}
	for _, tc := range cases {
		col, dir := SanitizeSort(tc.by, tc.dir)
		if col != tc.wantCol || dir != tc.wantOrder {
			t.Errorf("SanitizeSort(%q, %q) = (%q, %q), want (%q, %q)", tc.by, tc.dir, col, dir, tc.wantCol, tc.wantOrder)
		}
	}
}
