package preview

import (
	"archive/zip"
	"bytes"
	"testing"
)

func buildTestZip(t *testing.T, files map[string]string) *zip.Reader {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, content := range files {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatalf("create zip entry %s: %v", name, err)
		}
		if _, err := w.Write([]byte(content)); err != nil {
			t.Fatalf("write zip entry %s: %v", name, err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("close zip: %v", err)
	}
	zr, err := zip.NewReader(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
	if err != nil {
		t.Fatalf("open zip reader: %v", err)
	}
	return zr
}

func TestParseCSV(t *testing.T) {
	raw := []byte("Name;Role;Score\nAndera;Owner;100\nBudi;Guest;85\n")
	doc, err := ParseCSV("team.csv", raw)
	if err != nil {
		t.Fatalf("ParseCSV: %v", err)
	}
	if doc.Kind != "csv" || len(doc.Sheets) != 1 || len(doc.Sheets[0].Rows) != 3 {
		t.Fatalf("unexpected CSV preview: %+v", doc)
	}
	if doc.Sheets[0].Rows[1][0] != "Andera" || doc.Sheets[0].Rows[1][2] != "100" {
		t.Fatalf("unexpected CSV cells: %+v", doc.Sheets[0].Rows)
	}
}

func TestParseDOCX(t *testing.T) {
	zr := buildTestZip(t, map[string]string{
		"word/document.xml": `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Project Brief</w:t></w:r></w:p>
    <w:p><w:r><w:t>Hello LVN Drive</w:t></w:r></w:p>
    <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Item</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Qty</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
  </w:body>
</w:document>`,
	})
	doc, err := ParseDOCX("brief.docx", zr)
	if err != nil {
		t.Fatalf("ParseDOCX: %v", err)
	}
	if len(doc.Blocks) != 3 {
		t.Fatalf("expected 3 blocks, got %d: %+v", len(doc.Blocks), doc.Blocks)
	}
	if doc.Blocks[0].Type != "heading" || doc.Blocks[0].Text != "Project Brief" {
		t.Fatalf("unexpected heading block: %+v", doc.Blocks[0])
	}
	if doc.Blocks[2].Type != "table" || len(doc.Blocks[2].Rows) != 1 || doc.Blocks[2].Rows[0][1] != "Qty" {
		t.Fatalf("unexpected table block: %+v", doc.Blocks[2])
	}
}

func TestParseXLSX(t *testing.T) {
	zr := buildTestZip(t, map[string]string{
		"xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Budget" sheetId="1" r:id="rId1"/></sheets>
</workbook>`,
		"xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Target="worksheets/sheet1.xml"/>
</Relationships>`,
		"xl/sharedStrings.xml": `<?xml version="1.0" encoding="UTF-8"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <si><t>Category</t></si>
  <si><t>Server</t></si>
</sst>`,
		"xl/worksheets/sheet1.xml": `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1"><v>2026</v></c></row>
    <row r="2"><c r="A2" t="s"><v>1</v></c><c r="C2"><v>50</v></c></row>
  </sheetData>
</worksheet>`,
	})
	doc, err := ParseXLSX("budget.xlsx", zr)
	if err != nil {
		t.Fatalf("ParseXLSX: %v", err)
	}
	if len(doc.Sheets) != 1 || doc.Sheets[0].Name != "Budget" {
		t.Fatalf("unexpected sheets: %+v", doc.Sheets)
	}
	if doc.Sheets[0].Rows[0][0] != "Category" || doc.Sheets[0].Rows[0][1] != "" || doc.Sheets[0].Rows[0][2] != "2026" {
		t.Fatalf("unexpected sparse row alignment: %+v", doc.Sheets[0].Rows[0])
	}
}

func TestParsePPTX(t *testing.T) {
	zr := buildTestZip(t, map[string]string{
		"ppt/slides/slide2.xml": `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:p><a:r><a:t>Architecture</a:t></a:r></a:p><a:p><a:r><a:t>Modular Go</a:t></a:r></a:p></p:sld>`,
		"ppt/slides/slide1.xml": `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:p><a:r><a:t>LVN Drive</a:t></a:r></a:p></p:sld>`,
	})
	doc, err := ParsePPTX("deck.pptx", zr)
	if err != nil {
		t.Fatalf("ParsePPTX: %v", err)
	}
	if len(doc.Slides) != 2 || doc.Slides[0].Title != "LVN Drive" || doc.Slides[1].Title != "Architecture" {
		t.Fatalf("unexpected slide order/content: %+v", doc.Slides)
	}
}
