package gdrive

import (
	"testing"

	"google.golang.org/api/drive/v3"
)

func TestMapDriveFileOriginalDate(t *testing.T) {
	exifRec := mapDriveFile(1, &drive.File{
		Id:           "f1",
		Name:         "IMG_0175.JPG",
		MimeType:     "image/jpeg",
		CreatedTime:  "2026-12-25T04:42:00Z",
		ModifiedTime: "2026-12-25T04:42:00Z",
		ImageMediaMetadata: &drive.FileImageMediaMetadata{
			Time: "2023:08:14 17:32:05",
		},
	})
	if exifRec.CreatedTime == nil || exifRec.CreatedTime.Year() != 2023 || int(exifRec.CreatedTime.Month()) != 8 || exifRec.CreatedTime.Day() != 14 {
		t.Fatalf("expected EXIF date 2023-08-14, got %v", exifRec.CreatedTime)
	}

	waRec := mapDriveFile(1, &drive.File{
		Id:           "f2",
		Name:         "IMG-20221104-WA0012.jpg",
		MimeType:     "image/jpeg",
		CreatedTime:  "2026-12-25T04:42:00Z",
		ModifiedTime: "2026-12-25T04:42:00Z",
	})
	if waRec.CreatedTime == nil || waRec.CreatedTime.Year() != 2022 || int(waRec.CreatedTime.Month()) != 11 || waRec.CreatedTime.Day() != 4 {
		t.Fatalf("expected WhatsApp filename date 2022-11-04, got %v", waRec.CreatedTime)
	}

	pxlRec := mapDriveFile(1, &drive.File{
		Id:           "f3",
		Name:         "PXL_20240319_142210.mp4",
		MimeType:     "video/mp4",
		CreatedTime:  "2026-12-25T04:42:00Z",
		ModifiedTime: "2026-12-25T04:42:00Z",
	})
	if pxlRec.CreatedTime == nil || pxlRec.CreatedTime.Year() != 2024 || int(pxlRec.CreatedTime.Month()) != 3 || pxlRec.CreatedTime.Day() != 19 {
		t.Fatalf("expected PXL filename date 2024-03-19, got %v", pxlRec.CreatedTime)
	}

	plainRec := mapDriveFile(1, &drive.File{
		Id:           "f4",
		Name:         "IMG_0175.JPG",
		MimeType:     "image/jpeg",
		CreatedTime:  "2026-12-25T04:42:00Z",
		ModifiedTime: "2025-05-01T10:00:00Z",
	})
	if plainRec.CreatedTime == nil || plainRec.CreatedTime.Year() != 2025 || int(plainRec.CreatedTime.Month()) != 5 {
		t.Fatalf("expected earlier modifiedTime 2025-05-01, got %v", plainRec.CreatedTime)
	}
}
