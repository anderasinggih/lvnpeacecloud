package db

import (
	"testing"
	"time"

	"lvnpeace/backend/internal/model"
)

func TestDetectBurstGroups(t *testing.T) {
	base := time.Date(2026, 8, 12, 10, 0, 0, 0, time.UTC)
	mk := func(id, md5 string, offsetSec int, size int64) model.FileRecord {
		ts := base.Add(time.Duration(offsetSec) * time.Second)
		return model.FileRecord{
			ID:          id,
			Name:        "IMG_" + id + ".JPG",
			ParentID:    "folder1",
			FileType:    "image",
			Size:        size,
			MD5Checksum: md5,
			CanTrash:    true,
			CreatedTime: &ts,
		}
	}

	files := []model.FileRecord{
		mk("1", "m1", 0, 2_000_000),
		mk("2", "m2", 2, 2_800_000),
		mk("3", "m3", 5, 2_300_000),
		mk("4", "m2", 6, 2_800_000),
		mk("5", "m5", 120, 3_000_000),
	}

	groups := detectBurstGroups(files)
	if len(groups) != 1 {
		t.Fatalf("expected 1 burst group, got %d", len(groups))
	}
	if groups[0].Count != 3 {
		t.Fatalf("expected 3 unique shots in burst (deduping exact MD5), got %d", groups[0].Count)
	}
	if groups[0].Files[0].ID != "2" {
		t.Fatalf("expected largest shot id=2 first as keep candidate, got %s", groups[0].Files[0].ID)
	}
	if groups[0].WastedBytes != 4_300_000 {
		t.Fatalf("expected wasted 4300000, got %d", groups[0].WastedBytes)
	}
}
