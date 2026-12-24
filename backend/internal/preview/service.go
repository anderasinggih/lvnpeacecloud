package preview

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/csv"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"lvnpeace/backend/internal/db"
	"lvnpeace/backend/internal/storage"
)

const (
	maxPreviewBytes = 25 << 20 // 25 MiB cap for document parsing
	maxSheetRows    = 500
	maxSheetCols    = 50
)

type DocBlock struct {
	Type string     `json:"type"` // heading | paragraph | table
	Text string     `json:"text,omitempty"`
	Rows [][]string `json:"rows,omitempty"`
}

type SheetData struct {
	Name      string     `json:"name"`
	Rows      [][]string `json:"rows"`
	Truncated bool       `json:"truncated,omitempty"`
}

type SlideData struct {
	Index int      `json:"index"`
	Title string   `json:"title"`
	Lines []string `json:"lines"`
}

type DocumentPreview struct {
	Kind     string      `json:"kind"` // docx | xlsx | csv | pptx
	FileName string      `json:"fileName"`
	Blocks   []DocBlock  `json:"blocks,omitempty"`
	Sheets   []SheetData `json:"sheets,omitempty"`
	Slides   []SlideData `json:"slides,omitempty"`
}

type Service struct {
	db       *db.DB
	provider storage.Provider
}

func NewService(database *db.DB, provider storage.Provider) *Service {
	return &Service{db: database, provider: provider}
}

func DetectDocumentKind(name, mimeType string) string {
	ext := strings.ToLower(filepath.Ext(strings.TrimSpace(name)))
	m := strings.ToLower(strings.TrimSpace(mimeType))
	switch {
	case ext == ".docx" || m == "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
		return "docx"
	case ext == ".xlsx" || m == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
		return "xlsx"
	case ext == ".pptx" || m == "application/vnd.openxmlformats-officedocument.presentationml.presentation":
		return "pptx"
	case ext == ".csv" || m == "text/csv":
		return "csv"
	default:
		return ""
	}
}

func (s *Service) PreviewDocument(ctx context.Context, accountID int64, fileID string) (*DocumentPreview, error) {
	meta, err := s.db.GetFile(ctx, accountID, fileID)
	if err != nil {
		return nil, err
	}
	kind := DetectDocumentKind(meta.Name, meta.MimeType)
	if kind == "" {
		return nil, errors.New("unsupported document preview format")
	}
	if meta.Size > maxPreviewBytes {
		return nil, fmt.Errorf("file is too large for inline preview (max %d MB)", maxPreviewBytes>>20)
	}

	stream, err := s.provider.StreamFile(ctx, accountID, fileID, "")
	if err != nil {
		return nil, err
	}
	defer stream.Body.Close()

	if kind == "csv" {
		raw, err := io.ReadAll(io.LimitReader(stream.Body, maxPreviewBytes))
		if err != nil {
			return nil, err
		}
		return ParseCSV(meta.Name, raw)
	}

	tmp, err := os.CreateTemp("", "lvn-preview-*."+kind)
	if err != nil {
		return nil, err
	}
	tmpPath := tmp.Name()
	defer os.Remove(tmpPath)

	if _, err := io.Copy(tmp, io.LimitReader(stream.Body, maxPreviewBytes+1)); err != nil {
		_ = tmp.Close()
		return nil, err
	}
	_ = tmp.Close()

	zr, err := zip.OpenReader(tmpPath)
	if err != nil {
		return nil, fmt.Errorf("invalid %s archive: %w", kind, err)
	}
	defer zr.Close()

	switch kind {
	case "docx":
		return ParseDOCX(meta.Name, &zr.Reader)
	case "xlsx":
		return ParseXLSX(meta.Name, &zr.Reader)
	case "pptx":
		return ParsePPTX(meta.Name, &zr.Reader)
	default:
		return nil, errors.New("unsupported document format")
	}
}

// ParseCSV parses UTF-8 CSV (comma or semicolon delimited) into spreadsheet rows.
func ParseCSV(fileName string, raw []byte) (*DocumentPreview, error) {
	// Strip UTF-8 BOM if present
	raw = bytes.TrimPrefix(raw, []byte{0xEF, 0xBB, 0xBF})

	// Detect semicolon delimiter when header line has more ';' than ','
	comma := ','
	if firstNL := bytes.IndexByte(raw, '\n'); firstNL > 0 {
		firstLine := raw[:firstNL]
		if bytes.Count(firstLine, []byte{';'}) > bytes.Count(firstLine, []byte{','}) {
			comma = ';'
		}
	}

	r := csv.NewReader(bytes.NewReader(raw))
	r.Comma = comma
	r.FieldsPerRecord = -1
	r.LazyQuotes = true

	rows := make([][]string, 0, 64)
	truncated := false
	for {
		rec, err := r.Read()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			break
		}
		if len(rows) >= maxSheetRows {
			truncated = true
			break
		}
		if len(rec) > maxSheetCols {
			rec = rec[:maxSheetCols]
		}
		rows = append(rows, rec)
	}

	return &DocumentPreview{
		Kind:     "csv",
		FileName: fileName,
		Sheets: []SheetData{
			{Name: fileName, Rows: rows, Truncated: truncated},
		},
	}, nil
}

// ParseDOCX extracts headings, paragraphs, and tables from word/document.xml.
func ParseDOCX(fileName string, zr *zip.Reader) (*DocumentPreview, error) {
	docBytes, err := readZipEntry(zr, "word/document.xml")
	if err != nil {
		return nil, fmt.Errorf("read word/document.xml: %w", err)
	}

	dec := xml.NewDecoder(bytes.NewReader(docBytes))
	var blocks []DocBlock

	// Navigate to <body> and parse direct children <p> and <tbl>
	for {
		tok, err := dec.Token()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, err
		}
		se, ok := tok.(xml.StartElement)
		if !ok || se.Name.Local != "body" {
			continue
		}
		for {
			child, err := dec.Token()
			if errors.Is(err, io.EOF) {
				break
			}
			if err != nil {
				return nil, err
			}
			switch c := child.(type) {
			case xml.EndElement:
				if c.Name.Local == "body" {
					goto done
				}
			case xml.StartElement:
				switch c.Name.Local {
				case "p":
					blk, ok := parseDocxParagraph(dec)
					if ok {
						blocks = append(blocks, blk)
					}
				case "tbl":
					rows := parseDocxTable(dec)
					if len(rows) > 0 {
						blocks = append(blocks, DocBlock{Type: "table", Rows: rows})
					}
				default:
					_ = dec.Skip()
				}
			}
		}
	}
done:
	return &DocumentPreview{
		Kind:     "docx",
		FileName: fileName,
		Blocks:   blocks,
	}, nil
}

func parseDocxParagraph(dec *xml.Decoder) (DocBlock, bool) {
	var (
		sb        strings.Builder
		isHeading bool
		depth     = 1
	)
	for depth > 0 {
		tok, err := dec.Token()
		if err != nil {
			break
		}
		switch t := tok.(type) {
		case xml.StartElement:
			depth++
			switch t.Name.Local {
			case "pStyle":
				for _, a := range t.Attr {
					if a.Name.Local == "val" && strings.HasPrefix(strings.ToLower(a.Value), "heading") {
						isHeading = true
					}
				}
			case "t":
				var text string
				if err := dec.DecodeElement(&text, &t); err == nil {
					sb.WriteString(text)
				}
				depth--
			case "tab":
				sb.WriteString("    ")
			case "br":
				sb.WriteString("\n")
			}
		case xml.EndElement:
			depth--
		}
	}
	text := strings.TrimSpace(sb.String())
	if text == "" {
		return DocBlock{}, false
	}
	kind := "paragraph"
	if isHeading {
		kind = "heading"
	}
	return DocBlock{Type: kind, Text: text}, true
}

func parseDocxTable(dec *xml.Decoder) [][]string {
	var (
		rows    [][]string
		currRow []string
		currBuf strings.Builder
		inCell  bool
		depth   = 1
	)
	for depth > 0 {
		tok, err := dec.Token()
		if err != nil {
			break
		}
		switch t := tok.(type) {
		case xml.StartElement:
			depth++
			switch t.Name.Local {
			case "tr":
				currRow = nil
			case "tc":
				inCell = true
				currBuf.Reset()
			case "p":
				if inCell && currBuf.Len() > 0 {
					currBuf.WriteString("\n")
				}
			case "t":
				if inCell {
					var text string
					if err := dec.DecodeElement(&text, &t); err == nil {
						currBuf.WriteString(text)
					}
					depth--
				}
			}
		case xml.EndElement:
			depth--
			switch t.Name.Local {
			case "tc":
				if inCell {
					currRow = append(currRow, strings.TrimSpace(currBuf.String()))
					inCell = false
				}
			case "tr":
				if len(currRow) > 0 && len(rows) < maxSheetRows {
					rows = append(rows, currRow)
				}
			}
		}
	}
	return rows
}

// ParseXLSX extracts workbook sheets, shared strings, and cell grids from an OOXML .xlsx archive.
func ParseXLSX(fileName string, zr *zip.Reader) (*DocumentPreview, error) {
	shared := parseXLSXSharedStrings(zr)
	sheetTargets := parseXLSXWorkbookSheets(zr)
	if len(sheetTargets) == 0 {
		// Direct fallback to xl/worksheets/sheet1.xml if workbook.xml is non-standard
		for _, f := range zr.File {
			if strings.HasPrefix(f.Name, "xl/worksheets/sheet") && strings.HasSuffix(f.Name, ".xml") {
				sheetTargets = append(sheetTargets, xlsxSheetTarget{
					Name:   strings.TrimSuffix(path.Base(f.Name), ".xml"),
					Target: f.Name,
				})
			}
		}
		sort.Slice(sheetTargets, func(i, j int) bool { return sheetTargets[i].Target < sheetTargets[j].Target })
	}

	sheets := make([]SheetData, 0, len(sheetTargets))
	for _, st := range sheetTargets {
		raw, err := readZipEntry(zr, st.Target)
		if err != nil {
			continue
		}
		rows, truncated := parseXLSXWorksheet(raw, shared)
		sheets = append(sheets, SheetData{
			Name:      st.Name,
			Rows:      rows,
			Truncated: truncated,
		})
	}

	return &DocumentPreview{
		Kind:     "xlsx",
		FileName: fileName,
		Sheets:   sheets,
	}, nil
}

type xlsxSheetTarget struct {
	Name   string
	Target string
}

func parseXLSXSharedStrings(zr *zip.Reader) []string {
	raw, err := readZipEntry(zr, "xl/sharedStrings.xml")
	if err != nil {
		return nil
	}
	type sst struct {
		SI []struct {
			T string `xml:"t"`
			R []struct {
				T string `xml:"t"`
			} `xml:"r"`
		} `xml:"si"`
	}
	var doc sst
	if err := xml.Unmarshal(raw, &doc); err != nil {
		return nil
	}
	out := make([]string, 0, len(doc.SI))
	for _, item := range doc.SI {
		if len(item.R) > 0 {
			var sb strings.Builder
			for _, run := range item.R {
				sb.WriteString(run.T)
			}
			out = append(out, sb.String())
		} else {
			out = append(out, item.T)
		}
	}
	return out
}

func parseXLSXWorkbookSheets(zr *zip.Reader) []xlsxSheetTarget {
	wbRaw, err := readZipEntry(zr, "xl/workbook.xml")
	if err != nil {
		return nil
	}
	type wbXML struct {
		Sheets []struct {
			Name string `xml:"name,attr"`
			RID  string `xml:"http://schemas.openxmlformats.org/officeDocument/2006/relationships id,attr"`
			ID2  string `xml:"id,attr"`
		} `xml:"sheets>sheet"`
	}
	var wb wbXML
	if err := xml.Unmarshal(wbRaw, &wb); err != nil {
		return nil
	}

	relsMap := make(map[string]string)
	if relsRaw, err := readZipEntry(zr, "xl/_rels/workbook.xml.rels"); err == nil {
		type relsXML struct {
			Rels []struct {
				ID     string `xml:"Id,attr"`
				Target string `xml:"Target,attr"`
			} `xml:"Relationship"`
		}
		var rels relsXML
		if err := xml.Unmarshal(relsRaw, &rels); err == nil {
			for _, r := range rels.Rels {
				t := strings.TrimPrefix(r.Target, "/")
				if !strings.HasPrefix(t, "xl/") {
					t = path.Clean("xl/" + t)
				}
				relsMap[r.ID] = t
			}
		}
	}

	out := make([]xlsxSheetTarget, 0, len(wb.Sheets))
	for i, sh := range wb.Sheets {
		rid := sh.RID
		if rid == "" {
			rid = sh.ID2
		}
		target := relsMap[rid]
		if target == "" {
			target = fmt.Sprintf("xl/worksheets/sheet%d.xml", i+1)
		}
		out = append(out, xlsxSheetTarget{Name: sh.Name, Target: target})
	}
	return out
}

var cellColRe = regexp.MustCompile(`^([A-Za-z]+)`)

func colLettersToIndex(ref string) int {
	m := cellColRe.FindStringSubmatch(ref)
	if len(m) < 2 {
		return -1
	}
	idx := 0
	for _, ch := range strings.ToUpper(m[1]) {
		idx = idx*26 + int(ch-'A'+1)
	}
	return idx - 1
}

func parseXLSXWorksheet(raw []byte, shared []string) ([][]string, bool) {
	type cellXML struct {
		Ref    string `xml:"r,attr"`
		Type   string `xml:"t,attr"`
		Val    string `xml:"v"`
		Inline struct {
			T string `xml:"t"`
		} `xml:"is"`
	}
	type rowXML struct {
		Cells []cellXML `xml:"c"`
	}
	type sheetXML struct {
		Rows []rowXML `xml:"sheetData>row"`
	}
	var sh sheetXML
	if err := xml.Unmarshal(raw, &sh); err != nil {
		return nil, false
	}

	truncated := false
	rawRows := sh.Rows
	if len(rawRows) > maxSheetRows {
		rawRows = rawRows[:maxSheetRows]
		truncated = true
	}

	rows := make([][]string, 0, len(rawRows))
	maxCols := 0

	for _, r := range rawRows {
		var row []string
		for _, c := range r.Cells {
			colIdx := colLettersToIndex(c.Ref)
			if colIdx < 0 {
				colIdx = len(row)
			}
			if colIdx >= maxSheetCols {
				continue
			}
			for len(row) <= colIdx {
				row = append(row, "")
			}
			val := c.Val
			switch c.Type {
			case "s":
				if idx, err := strconv.Atoi(strings.TrimSpace(c.Val)); err == nil && idx >= 0 && idx < len(shared) {
					val = shared[idx]
				}
			case "inlineStr":
				val = c.Inline.T
			case "b":
				if c.Val == "1" {
					val = "TRUE"
				} else {
					val = "FALSE"
				}
			}
			row[colIdx] = val
		}
		if len(row) > maxCols {
			maxCols = len(row)
		}
		rows = append(rows, row)
	}

	// Normalize row widths so HTML tables stay aligned
	for i := range rows {
		for len(rows[i]) < maxCols {
			rows[i] = append(rows[i], "")
		}
	}
	return rows, truncated
}

var slideNumRe = regexp.MustCompile(`^ppt/slides/slide(\d+)\.xml$`)

// ParsePPTX extracts ordered slide titles and text lines from ppt/slides/slideN.xml.
func ParsePPTX(fileName string, zr *zip.Reader) (*DocumentPreview, error) {
	type slideEntry struct {
		num  int
		file *zip.File
	}
	var entries []slideEntry
	for _, f := range zr.File {
		m := slideNumRe.FindStringSubmatch(f.Name)
		if len(m) == 2 {
			n, _ := strconv.Atoi(m[1])
			entries = append(entries, slideEntry{num: n, file: f})
		}
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].num < entries[j].num })

	slides := make([]SlideData, 0, len(entries))
	for _, e := range entries {
		rc, err := e.file.Open()
		if err != nil {
			continue
		}
		raw, err := io.ReadAll(io.LimitReader(rc, 2<<20))
		_ = rc.Close()
		if err != nil {
			continue
		}
		lines := extractPPTXSlideLines(raw)
		title := fmt.Sprintf("Slide %d", e.num)
		body := lines
		if len(lines) > 0 {
			title = lines[0]
			body = lines[1:]
		}
		slides = append(slides, SlideData{
			Index: e.num,
			Title: title,
			Lines: body,
		})
	}

	return &DocumentPreview{
		Kind:     "pptx",
		FileName: fileName,
		Slides:   slides,
	}, nil
}

func extractPPTXSlideLines(raw []byte) []string {
	dec := xml.NewDecoder(bytes.NewReader(raw))
	var (
		lines   []string
		curr    strings.Builder
		inPara  bool
	)
	for {
		tok, err := dec.Token()
		if err != nil {
			break
		}
		switch t := tok.(type) {
		case xml.StartElement:
			switch t.Name.Local {
			case "p":
				inPara = true
				curr.Reset()
			case "t":
				if inPara {
					var txt string
					if err := dec.DecodeElement(&txt, &t); err == nil {
						curr.WriteString(txt)
					}
				}
			}
		case xml.EndElement:
			if t.Name.Local == "p" && inPara {
				inPara = false
				if line := strings.TrimSpace(curr.String()); line != "" {
					lines = append(lines, line)
				}
			}
		}
	}
	return lines
}

func readZipEntry(zr *zip.Reader, name string) ([]byte, error) {
	for _, f := range zr.File {
		if f.Name == name {
			rc, err := f.Open()
			if err != nil {
				return nil, err
			}
			defer rc.Close()
			return io.ReadAll(io.LimitReader(rc, 10<<20))
		}
	}
	return nil, os.ErrNotExist
}
