package service

import (
	"fmt"
	"strings"
	"testing"
)

const synctexSample = `SyncTeX Version:1
Input:1:C:\work\document.tex
Input:2:/usr/share/article.cls
Output:xdv
Magnification:1000
Unit:1
X Offset:4736286
Y Offset:4736286
Content:
!100
{1
[1,40:0,6578176:0,0,0
(1,12:0,6578176:0,0,0
x1,10:0,6578176
g1,10:0,=
x2,99:0,100
x1,11:0,7364608
)
]
}1
{2
x1,20:0,0
x1,10:0,0
}2
`

func TestParseSynctexKeepsFirstPlaceOfEachLine(t *testing.T) {
	got := parseSynctex(strings.NewReader(synctexSample), "document.tex")
	want := []linePosition{{10, 1, 172}, {11, 1, 184}, {12, 1, 172}, {20, 2, 72}, {40, 1, 172}}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestParseSynctexIgnoresRunningHeadAndPageNumber(t *testing.T) {
	const point = 65782 // one PDF point in scaled points
	var page strings.Builder
	page.WriteString("Input:1:document.tex\n{1\n")
	for _, at := range [][2]int{{9, 0}, {5, 50}, {6, 66}, {9, 82}, {8, 130}} {
		fmt.Fprintf(&page, "g1,%d:0,%d\n", at[0], at[1]*point)
	}
	// Line 8 is typeset on page 2; the page number of page 1 was set while TeX read it.
	fmt.Fprintf(&page, "}1\n{2\ng1,8:0,%d\ng1,8:0,%d\ng1,8:0,%d\n}2\n", 50*point, 66*point, 82*point)
	got := parseSynctex(strings.NewReader(page.String()), "document.tex")
	want := []linePosition{{5, 1, 122}, {6, 1, 138}, {8, 2, 122}, {9, 1, 154}}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestParseSynctexIgnoresOtherFilesAndDamage(t *testing.T) {
	if got := parseSynctex(strings.NewReader("Input:3:other.tex\n{1\nx3,1:0,5\nx9999999999999999999,1:1,1\n"), "document.tex"); len(got) != 0 {
		t.Fatalf("unexpected positions %v", got)
	}
}

func TestPositionStoreIsBounded(t *testing.T) {
	store := newPositionStore()
	for i := range maxPositionEntries + 3 {
		store.put(fmt.Sprint(i), []byte("x"))
	}
	store.put("empty", nil)
	if store.order.Len() != maxPositionEntries || len(store.entries) != maxPositionEntries || store.get("0") != nil || store.get("empty") != nil {
		t.Fatal("store must drop its oldest entries")
	}
}
