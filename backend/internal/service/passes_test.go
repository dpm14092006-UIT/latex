package service

import (
	"bytes"
	"compress/zlib"
	"context"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

func TestAuxSeedStoreIsBoundedAndForgets(t *testing.T) {
	store := newAuxSeedStore()
	for i := range maxAuxSeeds + 2 {
		store.put(fmt.Sprint(i), &auxSeed{files: auxiliaryFiles{"document.aux": []byte("x")}})
	}
	if entries, _ := store.stats(); entries != maxAuxSeeds || store.get("0") != nil || store.get("9") == nil {
		t.Fatalf("store must keep its newest %d seeds, has %d", maxAuxSeeds, entries)
	}
	store.put("9", &auxSeed{files: auxiliaryFiles{"document.aux": make([]byte, maxAuxSeedBytes+1)}})
	if store.get("9") != nil {
		t.Fatal("an oversized seed must replace the old one with nothing")
	}
	store.put("8", nil)
	if store.get("8") != nil {
		t.Fatal("a nil seed must forget the key")
	}
}

func TestAuxSeedKeyFollowsPreambleAndStyles(t *testing.T) {
	const head = `\documentclass{article}\begin{document}`
	style := func(data string) []fileAsset { return []fileAsset{{filename: "a.sty", data: []byte(data)}} }
	if auxSeedKey(head+"a", nil) != auxSeedKey(head+"b", nil) {
		t.Fatal("editing the body must keep the seed")
	}
	image := func(data string) []fileAsset { return []fileAsset{{filename: "a.png", data: []byte(data)}} }
	if auxSeedKey(head, image("1")) != auxSeedKey(head, image("2")) {
		t.Fatal("replacing an image must keep the seed")
	}
	for name, other := range map[string]string{
		"preamble": auxSeedKey(`\documentclass{report}\begin{document}`, style("1")),
		"style":    auxSeedKey(head, style("2")),
		"assets":   auxSeedKey(head, nil),
	} {
		if other == auxSeedKey(head, style("1")) {
			t.Errorf("changing the %s must change the seed key", name)
		}
	}
}

func TestBibliographyFingerprint(t *testing.T) {
	directory := t.TempDir()
	write := func(name, data string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(directory, name), []byte(data), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	fingerprint := func() string {
		t.Helper()
		value, err := bibliographyFingerprint(directory)
		if err != nil {
			t.Fatal(err)
		}
		return value
	}
	write("refs.bib", "@book{a}")
	write("document.aux", "\\relax \n\\citation{a}\n")
	if fingerprint() != "" {
		t.Fatal("citations without \\bibliography must not run BibTeX")
	}
	write("document.aux", "\\relax \n\\citation{a}\n\\bibdata{refs}\n\\newlabel{x}{{1}{1}}\n")
	first := fingerprint()
	write("document.aux", "\\relax \n\\citation{a}\n\\bibdata{refs}\n\\newlabel{x}{{2}{9}}\n")
	if first == "" || fingerprint() != first {
		t.Fatal("moving a label must not run BibTeX again")
	}
	write("refs.bib", "@book{a,title={B}}")
	if fingerprint() == first {
		t.Fatal("editing the .bib file must run BibTeX again")
	}
}

var pdfStream = regexp.MustCompile(`(?s)stream\r?\n(.*?)endstream`)

// inflatePDF returns the document with every compressed stream expanded.
func inflatePDF(pdf []byte) []byte {
	result := bytes.Clone(pdf)
	for _, match := range pdfStream.FindAllSubmatch(pdf, -1) {
		if reader, err := zlib.NewReader(bytes.NewReader(match[1])); err == nil {
			data, _ := io.ReadAll(reader)
			result = append(result, data...)
		}
	}
	return result
}

// newRealCompiler skips unless XeLaTeX is installed. A fixed date makes equal
// documents produce equal bytes.
func newRealCompiler(t *testing.T) *latexService {
	t.Helper()
	if testing.Short() || os.Getenv("VIETLATEX_SANDBOX") == "docker" {
		t.Skip("runs the local XeLaTeX")
	}
	if _, err := findXeLatex(); err != nil {
		t.Skip("XeLaTeX is not installed")
	}
	t.Setenv("SOURCE_DATE_EPOCH", "1700000000")
	t.Setenv("FORCE_SOURCE_DATE", "1")
	s := newLatexService()
	t.Cleanup(s.cancelAll)
	return s
}

// compileCounting returns the PDF and the number of XeLaTeX passes it took.
func compileCounting(t *testing.T, s *latexService, latex string, fresh bool, files ...fileAsset) ([]byte, int64) {
	t.Helper()
	ctx := context.Background()
	if fresh {
		ctx = context.WithValue(ctx, freshKey{}, true)
	}
	before := s.texPasses.Load()
	pdf, err := s.compileDocument(ctx, latex, files)
	if err != nil {
		if known := asServiceError(err); strings.Contains(known.log+known.message, ".sty' not found") {
			t.Skip("a LaTeX package is not installed")
		}
		t.Fatalf("compile failed: %v", err)
	}
	return pdf, s.texPasses.Load() - before
}

func TestFirstPassEvidenceStartsAnotherPass(t *testing.T) {
	s := newRealCompiler(t)
	const head = `\documentclass{article}`
	for _, test := range []struct {
		name, latex string
		files       []fileAsset
		passes      int64
	}{
		{"plain text", head + `\begin{document}\section{A}\label{a}Text\end{document}`, nil, 1},
		{"bookmarks", head + `\usepackage{hyperref}\begin{document}\section{A}Text\end{document}`, nil, 2},
		{"reference in a file", head + `\begin{document}\section{A}\label{a}\input{chapter}\end{document}`, []fileAsset{{filename: "chapter.tex", data: []byte(`See \ref{a}`)}}, 2},
		{"contents in a file", head + `\begin{document}\input{front}\section{B}Text\end{document}`, []fileAsset{{filename: "front.tex", data: []byte(`\tableofcontents`)}}, 2},
		{"position on the page", head + `\usepackage{tikz}\begin{document}\begin{tikzpicture}[remember picture,overlay]\node at (current page.center){X};\end{tikzpicture}\end{document}`, nil, 2},
	} {
		t.Run(test.name, func(t *testing.T) {
			pdf, passes := compileCounting(t, s, test.latex, true, test.files...)
			if passes != test.passes {
				t.Errorf("took %d passes, want %d", passes, test.passes)
			}
			if test.name == "bookmarks" && !bytes.Contains(inflatePDF(pdf), []byte("/Outlines")) {
				t.Error("the PDF has no bookmarks")
			}
		})
	}
}

// An edit compiled from the previous auxiliary files must give the PDF a clean
// compile gives, in fewer passes when nothing it refers to has moved.
func TestSeededCompileMatchesCleanCompile(t *testing.T) {
	s := newRealCompiler(t)
	refs := fileAsset{filename: "refs.bib", data: []byte("@book{knuth,author={Donald Knuth},title={The TeXbook},year={1984},publisher={AW}}\n@book{lamport,author={Leslie Lamport},title={LaTeX},year={1994},publisher={AW}}")}
	document := func(text, more string) string {
		return `\documentclass{article}\usepackage{hyperref}\begin{document}\tableofcontents\section{One}\label{one}` + text + ` \cite{knuth} See \ref{two}.` + more + `\section{Two}\label{two}End \ref{one}.\bibliographystyle{plain}\bibliography{refs}\end{document}`
	}
	_, first := compileCounting(t, s, document("Text", ""), false, refs)
	for _, test := range []struct {
		name, latex string
		file        fileAsset
		maxPasses   int64
	}{
		{"typing", document("Text edited", ""), refs, 1},
		{"new section", document("Text", `\section{Added}`), refs, 3},
		{"new citation", document("Text", `\cite{lamport}`), refs, 3},
		{"edited bibliography", document("Text", ""), fileAsset{filename: "refs.bib", data: bytes.ReplaceAll(refs.data, []byte("TeXbook"), []byte("Book of TeX"))}, 3},
	} {
		seeded, passes := compileCounting(t, s, test.latex, false, test.file)
		clean, cleanPasses := compileCounting(t, s, test.latex, true, test.file)
		if !bytes.Equal(seeded, clean) {
			t.Errorf("%s: the seeded PDF differs from a clean compile", test.name)
		}
		if passes > test.maxPasses {
			t.Errorf("%s: took %d passes, want at most %d", test.name, passes, test.maxPasses)
		}
		t.Logf("%s: %d passes seeded, %d clean, %d at first", test.name, passes, cleanPasses, first)
	}
}

// Auxiliary files of an earlier version may use commands the document no
// longer defines.
func TestIncompatibleSeedFallsBackToCleanCompile(t *testing.T) {
	s := newRealCompiler(t)
	const latex = `\documentclass{article}\begin{document}\section{A}\label{a}See \ref{a}.\end{document}`
	want, _ := compileCounting(t, s, latex, true)
	key := auxSeedKey(latex, nil)
	s.seeds.put(key, &auxSeed{files: auxiliaryFiles{"document.aux": []byte("\\undefinedcommand\n")}})
	got, _ := compileCounting(t, s, latex, false)
	if !bytes.Equal(got, want) {
		t.Fatal("a broken seed changed the PDF")
	}
	if seed := s.seeds.get(key); seed == nil || bytes.Contains(seed.files["document.aux"], []byte("undefinedcommand")) {
		t.Fatal("the broken seed must be replaced")
	}
}
