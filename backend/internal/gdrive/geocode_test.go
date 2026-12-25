package gdrive

import (
	"encoding/binary"
	"math"
	"testing"
)

func TestParseISO6709(t *testing.T) {
	lat, lon := ParseISO6709("-08.6500+115.2167+025.000/")
	if lat == nil || lon == nil {
		t.Fatalf("expected valid Bali coords")
	}
	if math.Abs(*lat-(-8.65)) > 0.001 || math.Abs(*lon-115.2167) > 0.001 {
		t.Fatalf("unexpected coords: %f, %f", *lat, *lon)
	}

	zLat, zLon := ParseISO6709("+00.0000+000.0000/")
	if zLat != nil || zLon != nil {
		t.Fatalf("expected null-island coords to be rejected")
	}
}

func TestParseTIFFGPS(t *testing.T) {
	tiff := make([]byte, 256)
	tiff[0], tiff[1] = 'I', 'I'
	binary.LittleEndian.PutUint16(tiff[2:4], 42)
	binary.LittleEndian.PutUint32(tiff[4:8], 8)

	binary.LittleEndian.PutUint16(tiff[8:10], 1)
	binary.LittleEndian.PutUint16(tiff[10:12], 0x8825)
	binary.LittleEndian.PutUint16(tiff[12:14], 4)
	binary.LittleEndian.PutUint32(tiff[14:18], 1)
	binary.LittleEndian.PutUint32(tiff[18:22], 32)

	binary.LittleEndian.PutUint16(tiff[32:34], 4)
	writeEntry := func(idx int, tag, typ uint16, cnt, val uint32) {
		off := 34 + idx*12
		binary.LittleEndian.PutUint16(tiff[off:off+2], tag)
		binary.LittleEndian.PutUint16(tiff[off+2:off+4], typ)
		binary.LittleEndian.PutUint32(tiff[off+4:off+8], cnt)
		binary.LittleEndian.PutUint32(tiff[off+8:off+12], val)
	}
	writeEntry(0, 0x0001, 2, 2, uint32('S'))
	writeEntry(1, 0x0002, 5, 3, 100)
	writeEntry(2, 0x0003, 2, 2, uint32('E'))
	writeEntry(3, 0x0004, 5, 3, 130)

	writeRat := func(off int, num, den uint32) {
		binary.LittleEndian.PutUint32(tiff[off:off+4], num)
		binary.LittleEndian.PutUint32(tiff[off+4:off+8], den)
	}
	writeRat(100, 7, 1)
	writeRat(108, 48, 1)
	writeRat(116, 0, 1)
	writeRat(130, 110, 1)
	writeRat(138, 21, 1)
	writeRat(146, 36, 1)

	lat, lon := parseTIFFGPS(tiff)
	if lat == nil || lon == nil {
		t.Fatalf("expected valid Yogyakarta EXIF GPS")
	}
	if math.Abs(*lat-(-7.8)) > 0.01 || math.Abs(*lon-110.36) > 0.01 {
		t.Fatalf("unexpected GPS: %f, %f", *lat, *lon)
	}
}

func TestFormatPlaceLabel(t *testing.T) {
	var nr nominatimResponse
	nr.Address.Town = "Ubud"
	nr.Address.State = "Bali"
	nr.Address.Country = "Indonesia"
	if got := formatPlaceLabel(nr); got != "Ubud, Bali, Indonesia" {
		t.Fatalf("unexpected place label: %q", got)
	}

	var nr2 nominatimResponse
	nr2.Address.City = "Jakarta"
	nr2.Address.State = "Special Capital Region of Jakarta"
	nr2.Address.Country = "Indonesia"
	if got := formatPlaceLabel(nr2); got != "Jakarta, Indonesia" {
		t.Fatalf("expected deduplicated Jakarta label, got %q", got)
	}
}
