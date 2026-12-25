package gdrive

import (
	"bytes"
	"context"
	"encoding/binary"
	"fmt"
	"io"
	"net/http"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const macEpochOffset int64 = 2082844800

var (
	reFilenameDateTimeSec = regexp.MustCompile(`(?:^|[^0-9])((?:199|20[0-3])[0-9])[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12][0-9]|3[01])(?:[\sT_-]|(?:\s+at\s+))([01][0-9]|2[0-3])[:._-]?([0-5][0-9])[:._-]?([0-5][0-9])(?:[^0-9]|$)`)
	reFilenameDateTimeMin = regexp.MustCompile(`(?:^|[^0-9])((?:199|20[0-3])[0-9])[-_.](0[1-9]|1[0-2])[-_.](0[1-9]|[12][0-9]|3[01])[\sT_-]([01][0-9]|2[0-3])[:._-]([0-5][0-9])(?:[^0-9]|$)`)
	reFilenameDateOnly    = regexp.MustCompile(`(?:^|[^0-9])((?:199|20[0-3])[0-9])[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12][0-9]|3[01])(?:[^0-9]|$)`)
	reFilenameUnixMillis  = regexp.MustCompile(`(?:^|[^0-9])(1[2-9][0-9]{11})(?:[^0-9]|$)`)
)

func isReasonableMediaTime(t time.Time) bool {
	return t.Year() >= 1995 && t.Before(time.Now().Add(48*time.Hour))
}

func parseExifTime(raw string) *time.Time {
	s := strings.TrimSpace(strings.TrimRight(raw, "\x00"))
	if s == "" {
		return nil
	}
	layouts := []string{
		"2006:01:02 15:04:05",
		"2006-01-02 15:04:05",
		time.RFC3339,
		"2006-01-02T15:04:05-0700",
		"2006-01-02T15:04:05+0000",
		"2006:01:02 15:04:05-07:00",
		"2006:01:02 15:04:05-0700",
		"2006:01:02 15:04:05Z07:00",
		"2006-01-02",
	}
	for _, layout := range layouts {
		if t, err := time.Parse(layout, s); err == nil {
			if isReasonableMediaTime(t) {
				u := t.UTC()
				return &u
			}
		}
	}
	return nil
}

func parseFilenameTime(name string) *time.Time {
	if m := reFilenameDateTimeSec.FindStringSubmatch(name); len(m) == 7 {
		yr, _ := strconv.Atoi(m[1])
		mo, _ := strconv.Atoi(m[2])
		da, _ := strconv.Atoi(m[3])
		hr, _ := strconv.Atoi(m[4])
		mi, _ := strconv.Atoi(m[5])
		se, _ := strconv.Atoi(m[6])
		t := time.Date(yr, time.Month(mo), da, hr, mi, se, 0, time.UTC)
		if t.Year() == yr && int(t.Month()) == mo && t.Day() == da && isReasonableMediaTime(t) {
			return &t
		}
	}
	if m := reFilenameDateTimeMin.FindStringSubmatch(name); len(m) == 6 {
		yr, _ := strconv.Atoi(m[1])
		mo, _ := strconv.Atoi(m[2])
		da, _ := strconv.Atoi(m[3])
		hr, _ := strconv.Atoi(m[4])
		mi, _ := strconv.Atoi(m[5])
		t := time.Date(yr, time.Month(mo), da, hr, mi, 0, 0, time.UTC)
		if t.Year() == yr && int(t.Month()) == mo && t.Day() == da && isReasonableMediaTime(t) {
			return &t
		}
	}
	if m := reFilenameDateOnly.FindStringSubmatch(name); len(m) == 4 {
		yr, _ := strconv.Atoi(m[1])
		mo, _ := strconv.Atoi(m[2])
		da, _ := strconv.Atoi(m[3])
		t := time.Date(yr, time.Month(mo), da, 12, 0, 0, 0, time.UTC)
		if t.Year() == yr && int(t.Month()) == mo && t.Day() == da && isReasonableMediaTime(t) {
			return &t
		}
	}
	if m := reFilenameUnixMillis.FindStringSubmatch(name); len(m) == 2 {
		if ms, err := strconv.ParseInt(m[1], 10, 64); err == nil {
			t := time.UnixMilli(ms).UTC()
			if t.Year() >= 2008 && isReasonableMediaTime(t) {
				return &t
			}
		}
	}
	return nil
}

func ParseJPEGExifTime(buf []byte) *time.Time {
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
				if t := parseTIFFExif(buf[segStart+6 : segEnd]); t != nil {
					return t
				}
			}
			pos += segLen
		}
	}
	if idx := bytes.Index(buf, []byte("Exif\x00\x00")); idx >= 0 && idx+14 < len(buf) {
		return parseTIFFExif(buf[idx+6:])
	}
	return nil
}

func parseTIFFExif(tiff []byte) *time.Time {
	if len(tiff) < 8 {
		return nil
	}
	var bo binary.ByteOrder
	if tiff[0] == 'I' && tiff[1] == 'I' {
		bo = binary.LittleEndian
	} else if tiff[0] == 'M' && tiff[1] == 'M' {
		bo = binary.BigEndian
	} else {
		return nil
	}
	if bo.Uint16(tiff[2:4]) != 42 {
		return nil
	}
	ifd0Off := int(bo.Uint32(tiff[4:8]))
	if ifd0Off <= 0 || ifd0Off+2 > len(tiff) {
		return nil
	}

	var dateTimeOrig, dateTimeDig, dateTimeBase *time.Time
	var exifIFDOff int

	readASCII := func(valOff, count int) string {
		if count <= 0 || count > 64 {
			return ""
		}
		if valOff < 0 || valOff+count > len(tiff) {
			return ""
		}
		return string(tiff[valOff : valOff+count])
	}

	scanIFD := func(off int, isExifSub bool) {
		if off <= 0 || off+2 > len(tiff) {
			return
		}
		entries := int(bo.Uint16(tiff[off : off+2]))
		p := off + 2
		for i := 0; i < entries && p+12 <= len(tiff); i++ {
			tag := bo.Uint16(tiff[p : p+2])
			typ := bo.Uint16(tiff[p+2 : p+4])
			cnt := int(bo.Uint32(tiff[p+4 : p+8]))
			if !isExifSub && tag == 0x8769 && (typ == 4 || typ == 3) {
				if typ == 4 {
					exifIFDOff = int(bo.Uint32(tiff[p+8 : p+12]))
				} else {
					exifIFDOff = int(bo.Uint16(tiff[p+8 : p+10]))
				}
			} else if typ == 2 {
				valOff := int(bo.Uint32(tiff[p+8 : p+12]))
				if cnt <= 4 {
					valOff = p + 8
				}
				raw := readASCII(valOff, cnt)
				switch tag {
				case 0x9003:
					if t := parseExifTime(raw); t != nil {
						dateTimeOrig = t
					}
				case 0x9004:
					if t := parseExifTime(raw); t != nil {
						dateTimeDig = t
					}
				case 0x0132:
					if t := parseExifTime(raw); t != nil {
						dateTimeBase = t
					}
				}
			}
			p += 12
		}
	}

	scanIFD(ifd0Off, false)
	if exifIFDOff > 0 {
		scanIFD(exifIFDOff, true)
	}
	if dateTimeOrig != nil {
		return dateTimeOrig
	}
	if dateTimeDig != nil {
		return dateTimeDig
	}
	return dateTimeBase
}

func ParseQuickTimeCreationTime(buf []byte) *time.Time {
	if len(buf) < 16 {
		return nil
	}
	if t := scanBMFFBoxes(buf, 0); t != nil {
		return t
	}
	searchFrom := 0
	for {
		idx := bytes.Index(buf[searchFrom:], []byte("moov"))
		if idx < 0 {
			break
		}
		abs := searchFrom + idx
		if abs >= 4 {
			boxSize := int(binary.BigEndian.Uint32(buf[abs-4 : abs]))
			if boxSize >= 16 && boxSize <= len(buf)-(abs-4)+1024*1024 {
				end := abs - 4 + boxSize
				if end > len(buf) {
					end = len(buf)
				}
				if t := scanBMFFBoxes(buf[abs+4:end], 1); t != nil {
					return t
				}
			}
		}
		searchFrom = abs + 4
		if searchFrom >= len(buf) {
			break
		}
	}
	return nil
}

func scanBMFFBoxes(buf []byte, depth int) *time.Time {
	if depth > 6 {
		return nil
	}
	var mvhdTime *time.Time
	var qtMetaTime *time.Time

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
			if t := scanBMFFBoxes(payload, depth+1); t != nil {
				if qtMetaTime == nil {
					qtMetaTime = t
				}
			}
		case "meta":
			if t := parseMetaBox(payload); t != nil {
				return t
			}
		case "mvhd":
			if t := parseMVHD(payload); t != nil {
				mvhdTime = t
			}
		}

		if int(boxSize) <= 0 || pos+int(boxSize) > len(buf) {
			break
		}
		pos += int(boxSize)
	}

	if qtMetaTime != nil {
		return qtMetaTime
	}
	return mvhdTime
}

func parseMVHD(payload []byte) *time.Time {
	if len(payload) < 12 {
		return nil
	}
	version := payload[0]
	var macSecs int64
	if version == 0 {
		macSecs = int64(binary.BigEndian.Uint32(payload[4:8]))
	} else if version == 1 && len(payload) >= 20 {
		macSecs = int64(binary.BigEndian.Uint64(payload[4:12]))
	} else {
		return nil
	}
	if macSecs <= macEpochOffset {
		return nil
	}
	t := time.Unix(macSecs-macEpochOffset, 0).UTC()
	if isReasonableMediaTime(t) {
		return &t
	}
	return nil
}

func parseMetaBox(payload []byte) *time.Time {
	if len(payload) < 8 {
		return nil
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
		return nil
	}

	pos = 0
	for pos+8 <= len(ilstBuf) {
		sz := int(binary.BigEndian.Uint32(ilstBuf[pos : pos+4]))
		if sz < 8 || pos+sz > len(ilstBuf) {
			break
		}
		rawKey := ilstBuf[pos+4 : pos+8]
		body := ilstBuf[pos+8 : pos+sz]
		isCreationKey := bytes.Equal(rawKey, []byte{0xA9, 'd', 'a', 'y'})
		if !isCreationKey && len(keys) > 0 {
			idx := int(binary.BigEndian.Uint32(rawKey))
			if idx >= 1 && idx <= len(keys) && strings.EqualFold(keys[idx-1], "com.apple.quicktime.creationdate") {
				isCreationKey = true
			}
		}
		if isCreationKey {
			if val := extractIlstDataString(body); val != "" {
				if t := parseExifTime(val); t != nil {
					return t
				}
			}
		}
		pos += sz
	}
	return nil
}

func parseMetaKeys(body []byte) []string {
	if len(body) < 8 {
		return nil
	}
	count := int(binary.BigEndian.Uint32(body[4:8]))
	if count <= 0 || count > 256 {
		return nil
	}
	keys := make([]string, 0, count)
	pos := 8
	for i := 0; i < count && pos+8 <= len(body); i++ {
		sz := int(binary.BigEndian.Uint32(body[pos : pos+4]))
		if sz < 8 || pos+sz > len(body) {
			break
		}
		keys = append(keys, string(body[pos+8:pos+sz]))
		pos += sz
	}
	return keys
}

func extractIlstDataString(body []byte) string {
	pos := 0
	for pos+8 <= len(body) {
		sz := int(binary.BigEndian.Uint32(body[pos : pos+4]))
		typ := string(body[pos+4 : pos+8])
		if sz < 8 || pos+sz > len(body) {
			break
		}
		if typ == "data" && sz > 16 {
			return strings.TrimSpace(string(body[pos+16 : pos+sz]))
		}
		pos += sz
	}
	return ""
}

func isQuickTimeFile(mimeType, name string) bool {
	m := strings.ToLower(mimeType)
	ext := strings.ToLower(filepath.Ext(name))
	return m == "video/quicktime" || m == "video/mp4" || m == "video/x-m4v" || m == "video/3gpp" ||
		ext == ".mov" || ext == ".mp4" || ext == ".m4v" || ext == ".3gp"
}

func isExifImageFile(mimeType, name string) bool {
	m := strings.ToLower(mimeType)
	ext := strings.ToLower(filepath.Ext(name))
	return m == "image/jpeg" || m == "image/heic" || m == "image/heif" || m == "image/webp" || m == "image/png" ||
		ext == ".jpg" || ext == ".jpeg" || ext == ".heic" || ext == ".heif" || ext == ".webp" || ext == ".png"
}

func fetchDriveRange(ctx context.Context, client *http.Client, fileID string, start, end int64) ([]byte, error) {
	if end < start {
		return nil, nil
	}
	endpoint := fmt.Sprintf("https://www.googleapis.com/drive/v3/files/%s?alt=media", fileID)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Range", fmt.Sprintf("bytes=%d-%d", start, end))
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusPartialContent && resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("range status %d", resp.StatusCode)
	}
	limit := end - start + 1
	if limit > 2*1024*1024 {
		limit = 2 * 1024 * 1024
	}
	return io.ReadAll(io.LimitReader(resp.Body, limit))
}

func ProbeDriveMediaDate(ctx context.Context, client *http.Client, fileID, mimeType, name string, size int64) (*time.Time, error) {
	if size <= 0 {
		return nil, nil
	}
	if isQuickTimeFile(mimeType, name) {
		headEnd := int64(131071)
		if size-1 < headEnd {
			headEnd = size - 1
		}
		head, err := fetchDriveRange(ctx, client, fileID, 0, headEnd)
		if err != nil {
			return nil, err
		}
		if t := ParseQuickTimeCreationTime(head); t != nil {
			return t, nil
		}
		if size > 131072 {
			tailStart := size - 524288
			if tailStart < 0 {
				tailStart = 0
			}
			tail, err := fetchDriveRange(ctx, client, fileID, tailStart, size-1)
			if err != nil {
				return nil, err
			}
			if t := ParseQuickTimeCreationTime(tail); t != nil {
				return t, nil
			}
			if size > 524288 {
				bigStart := size - 1572864
				if bigStart < 0 {
					bigStart = 0
				}
				bigTail, err := fetchDriveRange(ctx, client, fileID, bigStart, size-1)
				if err != nil {
					return nil, err
				}
				if t := ParseQuickTimeCreationTime(bigTail); t != nil {
					return t, nil
				}
			}
		}
		return nil, nil
	}
	if isExifImageFile(mimeType, name) {
		end := int64(65535)
		if size-1 < end {
			end = size - 1
		}
		head, err := fetchDriveRange(ctx, client, fileID, 0, end)
		if err != nil {
			return nil, err
		}
		return ParseJPEGExifTime(head), nil
	}
	return nil, nil
}
