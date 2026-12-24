package gdrive

import "testing"

func TestParseDriveRangeEnd(t *testing.T) {
	cases := []struct {
		hdr  string
		want int64
		ok   bool
	}{
		{"bytes=0-4194303", 4194304, true},
		{"bytes=0-0", 1, true},
		{"bytes=0-16777215", 16777216, true},
		{"", 0, false},
		{"invalid", 0, false},
	}
	for _, tc := range cases {
		got, ok := parseDriveRangeEnd(tc.hdr)
		if ok != tc.ok || got != tc.want {
			t.Errorf("parseDriveRangeEnd(%q) = (%d, %v), want (%d, %v)", tc.hdr, got, ok, tc.want, tc.ok)
		}
	}
}
