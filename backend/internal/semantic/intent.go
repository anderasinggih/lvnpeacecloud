package semantic

import (
	"strconv"
	"strings"
	"time"
)

type QueryIntent struct {
	Raw            string
	Keywords       []string
	FileType       string
	StarredOnly    bool
	ScreenshotOnly bool
	DateFrom       *time.Time
	DateTo         *time.Time
}

var typeAliases = map[string]string{
	"foto":     "image",
	"photo":    "image",
	"photos":   "image",
	"gambar":   "image",
	"image":    "image",
	"images":   "image",
	"pic":      "image",
	"pics":     "image",
	"picture":  "image",
	"pictures": "image",
	"video":    "video",
	"videos":   "video",
	"vidio":    "video",
	"rekaman":  "video",
	"clip":     "video",
	"movie":    "video",
	"audio":    "audio",
	"lagu":     "audio",
	"musik":    "audio",
	"music":    "audio",
	"voice":    "audio",
	"suara":    "audio",
	"pdf":      "pdf",
	"doc":      "doc",
	"docs":     "doc",
	"dokumen":  "doc",
	"document": "doc",
	"word":     "doc",
	"excel":    "doc",
	"zip":      "archive",
	"archive":  "archive",
	"arsip":    "archive",
	"rar":      "archive",
	"code":     "code",
	"kode":     "code",
}

var monthAliases = map[string]time.Month{
	"jan":       time.January,
	"january":   time.January,
	"januari":   time.January,
	"feb":       time.February,
	"february":  time.February,
	"februari":  time.February,
	"mar":       time.March,
	"march":     time.March,
	"maret":     time.March,
	"apr":       time.April,
	"april":     time.April,
	"may":       time.May,
	"mei":       time.May,
	"jun":       time.June,
	"june":      time.June,
	"juni":      time.June,
	"jul":       time.July,
	"july":      time.July,
	"juli":      time.July,
	"aug":       time.August,
	"august":    time.August,
	"agu":       time.August,
	"agustus":   time.August,
	"sep":       time.September,
	"sept":      time.September,
	"september": time.September,
	"oct":       time.October,
	"october":   time.October,
	"okt":       time.October,
	"oktober":   time.October,
	"nov":       time.November,
	"november":  time.November,
	"dec":       time.December,
	"december":  time.December,
	"des":       time.December,
	"desember":  time.December,
}

var fillerWords = map[string]struct{}{
	"di": {}, "yang": {}, "yg": {}, "sama": {}, "dengan": {}, "dg": {}, "dari": {},
	"ke": {}, "pada": {}, "untuk": {}, "buat": {}, "file": {}, "files": {},
	"in": {}, "on": {}, "at": {}, "the": {}, "of": {}, "from": {}, "with": {}, "by": {}, "for": {}, "my": {},
}

func ParseQueryIntent(raw string, now time.Time) QueryIntent {
	clean := strings.TrimSpace(raw)
	intent := QueryIntent{Raw: clean}
	if clean == "" {
		return intent
	}

	lower := strings.ToLower(clean)
	nowUTC := now.UTC()
	todayStart := time.Date(nowUTC.Year(), nowUTC.Month(), nowUTC.Day(), 0, 0, 0, 0, time.UTC)

	phrases := []struct {
		phrase string
		from   time.Time
		to     time.Time
	}{
		{"hari ini", todayStart, todayStart.AddDate(0, 0, 1)},
		{"today", todayStart, todayStart.AddDate(0, 0, 1)},
		{"kemarin", todayStart.AddDate(0, 0, -1), todayStart},
		{"yesterday", todayStart.AddDate(0, 0, -1), todayStart},
		{"minggu ini", todayStart.AddDate(0, 0, -7), todayStart.AddDate(0, 0, 1)},
		{"this week", todayStart.AddDate(0, 0, -7), todayStart.AddDate(0, 0, 1)},
		{"minggu lalu", todayStart.AddDate(0, 0, -14), todayStart.AddDate(0, 0, -7)},
		{"last week", todayStart.AddDate(0, 0, -14), todayStart.AddDate(0, 0, -7)},
		{"bulan ini", time.Date(nowUTC.Year(), nowUTC.Month(), 1, 0, 0, 0, 0, time.UTC), time.Date(nowUTC.Year(), nowUTC.Month()+1, 1, 0, 0, 0, 0, time.UTC)},
		{"this month", time.Date(nowUTC.Year(), nowUTC.Month(), 1, 0, 0, 0, 0, time.UTC), time.Date(nowUTC.Year(), nowUTC.Month()+1, 1, 0, 0, 0, 0, time.UTC)},
		{"bulan lalu", time.Date(nowUTC.Year(), nowUTC.Month()-1, 1, 0, 0, 0, 0, time.UTC), time.Date(nowUTC.Year(), nowUTC.Month(), 1, 0, 0, 0, 0, time.UTC)},
		{"last month", time.Date(nowUTC.Year(), nowUTC.Month()-1, 1, 0, 0, 0, 0, time.UTC), time.Date(nowUTC.Year(), nowUTC.Month(), 1, 0, 0, 0, 0, time.UTC)},
		{"tahun ini", time.Date(nowUTC.Year(), 1, 1, 0, 0, 0, 0, time.UTC), time.Date(nowUTC.Year()+1, 1, 1, 0, 0, 0, 0, time.UTC)},
		{"this year", time.Date(nowUTC.Year(), 1, 1, 0, 0, 0, 0, time.UTC), time.Date(nowUTC.Year()+1, 1, 1, 0, 0, 0, 0, time.UTC)},
		{"tahun lalu", time.Date(nowUTC.Year()-1, 1, 1, 0, 0, 0, 0, time.UTC), time.Date(nowUTC.Year(), 1, 1, 0, 0, 0, 0, time.UTC)},
		{"last year", time.Date(nowUTC.Year()-1, 1, 1, 0, 0, 0, 0, time.UTC), time.Date(nowUTC.Year(), 1, 1, 0, 0, 0, 0, time.UTC)},
	}
	for _, p := range phrases {
		if strings.Contains(lower, p.phrase) {
			f, t := p.from, p.to
			intent.DateFrom = &f
			intent.DateTo = &t
			lower = strings.ReplaceAll(lower, p.phrase, " ")
			break
		}
	}

	if strings.Contains(lower, "tangkap layar") {
		intent.ScreenshotOnly = true
		intent.FileType = "image"
		lower = strings.ReplaceAll(lower, "tangkap layar", " ")
	}

	tokens := strings.Fields(lower)
	var yearFound int
	var monthFound time.Month
	rawKeywords := make([]string, 0, len(tokens))

	for _, tok := range tokens {
		trimmed := strings.Trim(tok, ",.;:!?\"'()[]#")
		if trimmed == "" {
			continue
		}
		if trimmed == "screenshot" || trimmed == "screenshots" || trimmed == "ss" {
			intent.ScreenshotOnly = true
			if intent.FileType == "" {
				intent.FileType = "image"
			}
			continue
		}
		if trimmed == "favorit" || trimmed == "favorite" || trimmed == "favorites" || trimmed == "starred" || trimmed == "bintang" {
			intent.StarredOnly = true
			continue
		}
		if ft, ok := typeAliases[trimmed]; ok && intent.FileType == "" {
			intent.FileType = ft
			continue
		}
		if m, ok := monthAliases[trimmed]; ok && monthFound == 0 {
			monthFound = m
			continue
		}
		if len(trimmed) == 4 {
			if yr, err := strconv.Atoi(trimmed); err == nil && yr >= 1998 && yr <= nowUTC.Year()+1 && yearFound == 0 {
				yearFound = yr
				continue
			}
		}
		rawKeywords = append(rawKeywords, trimmed)
	}

	if intent.DateFrom == nil {
		if yearFound > 0 && monthFound > 0 {
			f := time.Date(yearFound, monthFound, 1, 0, 0, 0, 0, time.UTC)
			t := f.AddDate(0, 1, 0)
			intent.DateFrom = &f
			intent.DateTo = &t
		} else if yearFound > 0 {
			f := time.Date(yearFound, 1, 1, 0, 0, 0, 0, time.UTC)
			t := time.Date(yearFound+1, 1, 1, 0, 0, 0, 0, time.UTC)
			intent.DateFrom = &f
			intent.DateTo = &t
		} else if monthFound > 0 {
			yr := nowUTC.Year()
			if monthFound > nowUTC.Month() {
				yr--
			}
			f := time.Date(yr, monthFound, 1, 0, 0, 0, 0, time.UTC)
			t := f.AddDate(0, 1, 0)
			intent.DateFrom = &f
			intent.DateTo = &t
		}
	}

	filtered := make([]string, 0, len(rawKeywords))
	for _, kw := range rawKeywords {
		if _, isFiller := fillerWords[kw]; isFiller {
			continue
		}
		filtered = append(filtered, kw)
	}
	if len(filtered) > 0 {
		intent.Keywords = filtered
	} else if !intent.HasStructuredFilter() && len(rawKeywords) > 0 {
		intent.Keywords = rawKeywords
	}
	return intent
}

func (q QueryIntent) HasStructuredFilter() bool {
	return q.FileType != "" || q.StarredOnly || q.ScreenshotOnly || q.DateFrom != nil
}
