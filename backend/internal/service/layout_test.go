package service

import (
	"strings"
	"testing"
)

func TestLayoutWarnings(t *testing.T) {
	source := "\\begin{tabular}{c}\nwide\n\\end{tabular}\n\\includegraphics{a}\n\\begin{equation}\nx\n\\end{equation}"
	log := "Overfull \\hbox (23.55pt too wide) in paragraph at lines 2--3\nOverfull \\vbox (10pt too high) detected at line 4\nOverfull \\hbox (1.1pt too wide) detected at line 7\n"
	got := layoutWarnings([]byte(log), source)
	if got != "table:h:23.55:2,image:v:10:4,math:h:1.1:7" {
		t.Fatal(got)
	}
	if layoutWarnings([]byte("Underfull \\hbox"), source) != "" {
		t.Fatal("underfull is not overflow")
	}
	if len(strings.Split(layoutWarnings([]byte(strings.Repeat(log, 40)), source), ",")) != 64 {
		t.Fatal("header bound")
	}
	missing := "Missing character: There is no 漢 (U+6F22) in font x!\nMissing character: There is no 漢 in font y!\n"
	if got := layoutWarnings([]byte(missing+log), "a\n漢"); got != "glyph:u:6F22:2,box:h:23.55:2,box:v:10:4,box:h:1.1:7" {
		t.Fatal(got)
	}
	c := newPDFCache()
	c.putLayout("pdf", []byte("test"), got)
	var saved string
	if string(c.getLayout("pdf", &saved)) != "test" || saved != got {
		t.Fatal("cached layout missing")
	}
}
