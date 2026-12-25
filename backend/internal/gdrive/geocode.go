package gdrive

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var reISO6709 = regexp.MustCompile(`([+-]\d{1,2}(?:\.\d+)?)([+-]\d{1,3}(?:\.\d+)?)`)

func isValidCoords(lat, lon float64) bool {
	if math.IsNaN(lat) || math.IsNaN(lon) || math.IsInf(lat, 0) || math.IsInf(lon, 0) {
		return false
	}
	if lat < -90 || lat > 90 || lon < -180 || lon > 180 {
		return false
	}
	if math.Abs(lat) < 0.0001 && math.Abs(lon) < 0.0001 {
		return false
	}
	return true
}

func ParseISO6709(raw string) (*float64, *float64) {
	m := reISO6709.FindStringSubmatch(strings.TrimSpace(raw))
	if len(m) != 3 {
		return nil, nil
	}
	lat, err1 := strconv.ParseFloat(m[1], 64)
	lon, err2 := strconv.ParseFloat(m[2], 64)
	if err1 != nil || err2 != nil || !isValidCoords(lat, lon) {
		return nil, nil
	}
	return &lat, &lon
}

func ParseJPEGExifLocation(buf []byte) (*float64, *float64) {
	if len(buf) >= 2 && buf[0] == 0xFF && buf[1] == 0xD8 {
		pos := 2
		for pos+4 <= len(buf) {
			for pos < len(buf) && buf[pos] != 0xFF {
				pos++
			}
			for pos < len(buf) && buf[pos] == 0xFF {
				pos++
			}
			if pos >= len(buf) {
				break
			}
			marker := buf[pos]
			pos++
			if marker == 0xD9 || marker == 0xDA {
				break
			}
			if marker == 0x01 || (marker >= 0xD0 && marker <= 0xD7) {
				continue
			}
			if pos+2 > len(buf) {
				break
			}
			segLen := int(binary.BigEndian.Uint16(buf[pos : pos+2]))
			if segLen < 2 {
				break
			}
			segStart := pos + 2
			segEnd := pos + segLen
			if segEnd > len(buf) {
				segEnd = len(buf)
			}
			if marker == 0xE1 && segStart+6 <= segEnd && bytes.Equal(buf[segStart:segStart+6], []byte("Exif\x00\x00")) {
				if lat, lon := parseTIFFGPS(buf[segStart+6 : segEnd]); lat != nil && lon != nil {
					return lat, lon
				}
			}
			pos += segLen
		}
	}
	if idx := bytes.Index(buf, []byte("Exif\x00\x00")); idx >= 0 && idx+14 < len(buf) {
		return parseTIFFGPS(buf[idx+6:])
	}
	return nil, nil
}

func parseTIFFGPS(tiff []byte) (*float64, *float64) {
	if len(tiff) < 8 {
		return nil, nil
	}
	var bo binary.ByteOrder
	if tiff[0] == 'I' && tiff[1] == 'I' {
		bo = binary.LittleEndian
	} else if tiff[0] == 'M' && tiff[1] == 'M' {
		bo = binary.BigEndian
	} else {
		return nil, nil
	}
	if bo.Uint16(tiff[2:4]) != 42 {
		return nil, nil
	}
	ifd0Off := int(bo.Uint32(tiff[4:8]))
	if ifd0Off <= 0 || ifd0Off+2 > len(tiff) {
		return nil, nil
	}

	var gpsIFDOff int
	entries0 := int(bo.Uint16(tiff[ifd0Off : ifd0Off+2]))
	p := ifd0Off + 2
	for i := 0; i < entries0 && p+12 <= len(tiff); i++ {
		tag := bo.Uint16(tiff[p : p+2])
		typ := bo.Uint16(tiff[p+2 : p+4])
		if tag == 0x8825 && (typ == 4 || typ == 3) {
			if typ == 4 {
				gpsIFDOff = int(bo.Uint32(tiff[p+8 : p+12]))
			} else {
				gpsIFDOff = int(bo.Uint16(tiff[p+8 : p+10]))
			}
			break
		}
		p += 12
	}
	if gpsIFDOff <= 0 || gpsIFDOff+2 > len(tiff) {
		return nil, nil
	}

	readRational3 := func(off int) (float64, bool) {
		if off < 0 || off+24 > len(tiff) {
			return 0, false
		}
		var vals [3]float64
		for i := 0; i < 3; i++ {
			num := bo.Uint32(tiff[off+i*8 : off+i*8+4])
			den := bo.Uint32(tiff[off+i*8+4 : off+i*8+8])
			if den == 0 {
				return 0, false
			}
			vals[i] = float64(num) / float64(den)
		}
		return vals[0] + vals[1]/60.0 + vals[2]/3600.0, true
	}

	var (
		latRef, lonRef string
		latVal, lonVal float64
		hasLat, hasLon bool
	)
	entriesG := int(bo.Uint16(tiff[gpsIFDOff : gpsIFDOff+2]))
	p = gpsIFDOff + 2
	for i := 0; i < entriesG && p+12 <= len(tiff); i++ {
		tag := bo.Uint16(tiff[p : p+2])
		typ := bo.Uint16(tiff[p+2 : p+4])
		cnt := int(bo.Uint32(tiff[p+4 : p+8]))
		switch tag {
		case 0x0001:
			if typ == 2 && cnt >= 1 {
				latRef = strings.ToUpper(string(tiff[p+8 : p+9]))
			}
		case 0x0003:
			if typ == 2 && cnt >= 1 {
				lonRef = strings.ToUpper(string(tiff[p+8 : p+9]))
			}
		case 0x0002:
			if typ == 5 && cnt == 3 {
				off := int(bo.Uint32(tiff[p+8 : p+12]))
				if v, ok := readRational3(off); ok {
					latVal = v
					hasLat = true
				}
			}
		case 0x0004:
			if typ == 5 && cnt == 3 {
				off := int(bo.Uint32(tiff[p+8 : p+12]))
				if v, ok := readRational3(off); ok {
					lonVal = v
					hasLon = true
				}
			}
		}
		p += 12
	}

	if !hasLat || !hasLon {
		return nil, nil
	}
	if latRef == "S" {
		latVal = -latVal
	}
	if lonRef == "W" {
		lonVal = -lonVal
	}
	if !isValidCoords(latVal, lonVal) {
		return nil, nil
	}
	return &latVal, &lonVal
}

func ParseQuickTimeLocation(buf []byte) (*float64, *float64) {
	if len(buf) < 16 {
		return nil, nil
	}
	if lat, lon := scanBMFFLocation(buf, 0); lat != nil && lon != nil {
		return lat, lon
	}
	if idx := bytes.Index(buf, []byte{0xA9, 'x', 'y', 'z'}); idx >= 0 && idx+12 < len(buf) {
		end := idx + 64
		if end > len(buf) {
			end = len(buf)
		}
		if lat, lon := ParseISO6709(string(buf[idx+4 : end])); lat != nil && lon != nil {
			return lat, lon
		}
	}
	return nil, nil
}

func scanBMFFLocation(buf []byte, depth int) (*float64, *float64) {
	if depth > 6 {
		return nil, nil
	}
	pos := 0
	for pos+8 <= len(buf) {
		size32 := uint64(binary.BigEndian.Uint32(buf[pos : pos+4]))
		boxType := string(buf[pos+4 : pos+8])
		hdrLen := 8
		boxSize := size32
		if size32 == 1 {
			if pos+16 > len(buf) {
				break
			}
			boxSize = binary.BigEndian.Uint64(buf[pos+8 : pos+16])
			hdrLen = 16
		} else if size32 == 0 {
			boxSize = uint64(len(buf) - pos)
		}
		if boxSize < uint64(hdrLen) {
			break
		}
		end := pos + int(boxSize)
		if end < pos || end > len(buf) {
			end = len(buf)
		}
		payload := buf[pos+hdrLen : end]

		switch boxType {
		case "moov", "udta":
			if lat, lon := scanBMFFLocation(payload, depth+1); lat != nil && lon != nil {
				return lat, lon
			}
		case "meta":
			if lat, lon := parseMetaLocation(payload); lat != nil && lon != nil {
				return lat, lon
			}
		default:
			if bytes.Equal(buf[pos+4:pos+8], []byte{0xA9, 'x', 'y', 'z'}) {
				if lat, lon := ParseISO6709(string(payload)); lat != nil && lon != nil {
					return lat, lon
				}
			}
		}

		if int(boxSize) <= 0 || pos+int(boxSize) > len(buf) {
			break
		}
		pos += int(boxSize)
	}
	return nil, nil
}

func parseMetaLocation(payload []byte) (*float64, *float64) {
	if len(payload) < 8 {
		return nil, nil
	}
	inner := payload
	if len(payload) >= 12 {
		t0 := string(payload[4:8])
		t4 := string(payload[8:12])
		if t0 != "hdlr" && t0 != "keys" && t0 != "ilst" && (t4 == "hdlr" || t4 == "keys" || t4 == "ilst") {
			inner = payload[4:]
		}
	}

	var keys []string
	var ilstBuf []byte
	pos := 0
	for pos+8 <= len(inner) {
		sz := int(binary.BigEndian.Uint32(inner[pos : pos+4]))
		typ := string(inner[pos+4 : pos+8])
		if sz < 8 || pos+sz > len(inner) {
			break
		}
		body := inner[pos+8 : pos+sz]
		switch typ {
		case "keys":
			keys = parseMetaKeys(body)
		case "ilst":
			ilstBuf = body
		}
		pos += sz
	}
	if len(ilstBuf) == 0 {
		return nil, nil
	}

	pos = 0
	for pos+8 <= len(ilstBuf) {
		sz := int(binary.BigEndian.Uint32(ilstBuf[pos : pos+4]))
		if sz < 8 || pos+sz > len(ilstBuf) {
			break
		}
		rawKey := ilstBuf[pos+4 : pos+8]
		body := ilstBuf[pos+8 : pos+sz]
		isLocKey := bytes.Equal(rawKey, []byte{0xA9, 'x', 'y', 'z'})
		if !isLocKey && len(keys) > 0 {
			idx := int(binary.BigEndian.Uint32(rawKey))
			if idx >= 1 && idx <= len(keys) && strings.EqualFold(keys[idx-1], "com.apple.quicktime.location.ISO6709") {
				isLocKey = true
			}
		}
		if isLocKey {
			if val := extractIlstDataString(body); val != "" {
				if lat, lon := ParseISO6709(val); lat != nil && lon != nil {
					return lat, lon
				}
			}
		}
		pos += sz
	}
	return nil, nil
}

func ProbeDriveMediaLocation(ctx context.Context, client *http.Client, fileID, mimeType, name string, size int64) (*float64, *float64, error) {
	if size <= 0 {
		return nil, nil, nil
	}
	if isQuickTimeFile(mimeType, name) {
		headEnd := int64(131071)
		if size-1 < headEnd {
			headEnd = size - 1
		}
		head, err := fetchDriveRange(ctx, client, fileID, 0, headEnd)
		if err != nil {
			return nil, nil, err
		}
		if lat, lon := ParseQuickTimeLocation(head); lat != nil && lon != nil {
			return lat, lon, nil
		}
		if size > 131072 {
			tailStart := size - 524288
			if tailStart < 0 {
				tailStart = 0
			}
			tail, err := fetchDriveRange(ctx, client, fileID, tailStart, size-1)
			if err != nil {
				return nil, nil, err
			}
			if lat, lon := ParseQuickTimeLocation(tail); lat != nil && lon != nil {
				return lat, lon, nil
			}
		}
		return nil, nil, nil
	}
	if isExifImageFile(mimeType, name) {
		end := int64(65535)
		if size-1 < end {
			end = size - 1
		}
		head, err := fetchDriveRange(ctx, client, fileID, 0, end)
		if err != nil {
			return nil, nil, err
		}
		lat, lon := ParseJPEGExifLocation(head)
		return lat, lon, nil
	}
	return nil, nil, nil
}

type nominatimResponse struct {
	Name    string `json:"name"`
	Address struct {
		City         string `json:"city"`
		Town         string `json:"town"`
		Village      string `json:"village"`
		Municipality string `json:"municipality"`
		County       string `json:"county"`
		State        string `json:"state"`
		Region       string `json:"region"`
		Country      string `json:"country"`
	} `json:"address"`
}

func formatPlaceLabel(nr nominatimResponse) string {
	city := firstNonEmpty(
		nr.Address.City,
		nr.Address.Town,
		nr.Address.Municipality,
		nr.Address.Village,
		nr.Address.County,
		nr.Name,
	)
	state := firstNonEmpty(nr.Address.State, nr.Address.Region)
	country := strings.TrimSpace(nr.Address.Country)

	parts := make([]string, 0, 3)
	addPart := func(s string) {
		s = strings.TrimSpace(s)
		if s == "" {
			return
		}
		low := strings.ToLower(s)
		for _, p := range parts {
			pl := strings.ToLower(p)
			if pl == low || strings.Contains(pl, low) || strings.Contains(low, pl) {
				return
			}
		}
		parts = append(parts, s)
	}
	addPart(city)
	addPart(state)
	addPart(country)
	out := strings.Join(parts, ", ")
	if len(out) > 155 {
		out = out[:155]
	}
	return out
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if t := strings.TrimSpace(v); t != "" {
			return t
		}
	}
	return ""
}

var nominatimHTTP = &http.Client{Timeout: 10 * time.Second}

func reverseGeocodeBucket(ctx context.Context, lat, lon float64) (string, error) {
	u := fmt.Sprintf(
		"https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=%.4f&lon=%.4f&zoom=10&accept-language=en",
		lat, lon,
	)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", "LVNCloud/1.0 (+https://lvnpeace.my.id)")
	resp, err := nominatimHTTP.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("nominatim status %d", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 128*1024))
	if err != nil {
		return "", err
	}
	var nr nominatimResponse
	if err := json.Unmarshal(raw, &nr); err != nil {
		return "", err
	}
	return formatPlaceLabel(nr), nil
}
