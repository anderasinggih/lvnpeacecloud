package gdrive

import (
	"bytes"
	"encoding/binary"
	"testing"
	"time"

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
	if !exifRec.MediaDateChecked {
		t.Fatalf("expected MediaDateChecked=true when EXIF present")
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

	minRec := mapDriveFile(1, &drive.File{
		Id:           "f3",
		Name:         "2024_04_16_10_07_IMG_3730.MOV",
		MimeType:     "video/quicktime",
		CreatedTime:  "2026-12-24T22:17:19Z",
		ModifiedTime: "2026-12-24T22:17:19Z",
	})
	if minRec.CreatedTime == nil || minRec.CreatedTime.Year() != 2024 || int(minRec.CreatedTime.Month()) != 4 || minRec.CreatedTime.Day() != 16 || minRec.CreatedTime.Hour() != 10 || minRec.CreatedTime.Minute() != 7 {
		t.Fatalf("expected 2024-04-16 10:07, got %v", minRec.CreatedTime)
	}

	msRec := mapDriveFile(1, &drive.File{
		Id:           "f4",
		Name:         "1611248723415.JPG",
		MimeType:     "image/jpeg",
		CreatedTime:  "2026-12-24T22:23:27Z",
		ModifiedTime: "2026-12-24T22:23:27Z",
	})
	if msRec.CreatedTime == nil || msRec.CreatedTime.Year() != 2021 || int(msRec.CreatedTime.Month()) != 1 || msRec.CreatedTime.Day() != 21 {
		t.Fatalf("expected unix ms date 2021-01-21, got %v", msRec.CreatedTime)
	}

	plainRec := mapDriveFile(1, &drive.File{
		Id:           "f5",
		Name:         "IMG_0175.JPG",
		MimeType:     "image/jpeg",
		CreatedTime:  "2026-12-25T04:42:00Z",
		ModifiedTime: "2025-05-01T10:00:00Z",
	})
	if plainRec.CreatedTime == nil || plainRec.CreatedTime.Year() != 2025 || int(plainRec.CreatedTime.Month()) != 5 {
		t.Fatalf("expected earlier modifiedTime 2025-05-01, got %v", plainRec.CreatedTime)
	}
}

func TestParseJPEGExifTime(t *testing.T) {
	var tiff bytes.Buffer
	tiff.Write([]byte{'I', 'I'})
	_ = binary.Write(&tiff, binary.LittleEndian, uint16(42))
	_ = binary.Write(&tiff, binary.LittleEndian, uint32(8))

	_ = binary.Write(&tiff, binary.LittleEndian, uint16(1))
	_ = binary.Write(&tiff, binary.LittleEndian, uint16(0x8769))
	_ = binary.Write(&tiff, binary.LittleEndian, uint16(4))
	_ = binary.Write(&tiff, binary.LittleEndian, uint32(1))
	_ = binary.Write(&tiff, binary.LittleEndian, uint32(26))
	_ = binary.Write(&tiff, binary.LittleEndian, uint32(0))

	_ = binary.Write(&tiff, binary.LittleEndian, uint16(1))
	_ = binary.Write(&tiff, binary.LittleEndian, uint16(0x9003))
	_ = binary.Write(&tiff, binary.LittleEndian, uint16(2))
	_ = binary.Write(&tiff, binary.LittleEndian, uint32(20))
	_ = binary.Write(&tiff, binary.LittleEndian, uint32(44))
	_ = binary.Write(&tiff, binary.LittleEndian, uint32(0))

	tiff.WriteString("2022:07:19 08:15:30\x00")

	var jpeg bytes.Buffer
	jpeg.Write([]byte{0xFF, 0xD8, 0xFF, 0xE1})
	app1Payload := append([]byte("Exif\x00\x00"), tiff.Bytes()...)
	_ = binary.Write(&jpeg, binary.BigEndian, uint16(len(app1Payload)+2))
	jpeg.Write(app1Payload)
	jpeg.Write([]byte{0xFF, 0xD9})

	got := ParseJPEGExifTime(jpeg.Bytes())
	if got == nil || got.Year() != 2022 || int(got.Month()) != 7 || got.Day() != 19 || got.Hour() != 8 {
		t.Fatalf("expected 2022-07-19 08:15:30, got %v", got)
	}
}

func TestParseQuickTimeCreationTime(t *testing.T) {
	target := time.Date(2023, 11, 5, 16, 45, 0, 0, time.UTC)
	macSecs := uint32(target.Unix() + macEpochOffset)

	var mvhdPayload bytes.Buffer
	mvhdPayload.Write([]byte{0, 0, 0, 0})
	_ = binary.Write(&mvhdPayload, binary.BigEndian, macSecs)
	_ = binary.Write(&mvhdPayload, binary.BigEndian, macSecs)

	var mvhd bytes.Buffer
	_ = binary.Write(&mvhd, binary.BigEndian, uint32(8+mvhdPayload.Len()))
	mvhd.WriteString("mvhd")
	mvhd.Write(mvhdPayload.Bytes())

	var moov bytes.Buffer
	_ = binary.Write(&moov, binary.BigEndian, uint32(8+mvhd.Len()))
	moov.WriteString("moov")
	moov.Write(mvhd.Bytes())

	tailSlice := append([]byte("junk-from-end-of-mdat-stream-"), moov.Bytes()...)
	got := ParseQuickTimeCreationTime(tailSlice)
	if got == nil || !got.Equal(target) {
		t.Fatalf("expected %v, got %v", target, got)
	}
}
