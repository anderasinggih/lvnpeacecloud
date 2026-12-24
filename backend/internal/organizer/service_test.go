package organizer

import "testing"

func TestSanitizeFolderName(t *testing.T) {
	cases := map[string]string{
		"  Finance / Receipts  ": "Finance - Receipts",
		"..":                     "",
		"../Secret":              "-Secret",
		"Work":                   "Work",
	}
	for in, want := range cases {
		if got := sanitizeFolderName(in); got != want {
			t.Fatalf("sanitizeFolderName(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestParseModelMoves(t *testing.T) {
	raw := "```json\n{\"moves\":[{\"fileId\":\"f1\",\"targetFolder\":\"Finance\",\"reason\":\"Invoice\"}]}\n```"
	moves, err := parseModelMoves(raw)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(moves) != 1 || moves[0].FileID != "f1" || moves[0].TargetFolder != "Finance" {
		t.Fatalf("unexpected moves: %+v", moves)
	}
}
