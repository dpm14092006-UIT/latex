package service

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sync/atomic"
	"testing"
)

func TestMarkdownConversion(t *testing.T) {
	t.Setenv("VIETLATEX_APP_PATH", filepath.Join("..", "..", ".."))
	if _, err := findPandoc(); err != nil {
		t.Skip("Pandoc unavailable")
	}
	s := newWordService()
	defer s.cancelAll()
	var fetched atomic.Bool
	server := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { fetched.Store(true) }))
	defer server.Close()
	input := []byte("# Đề tài\n\n**Mẫu** $x^2$.\n\n- Dữ liệu\n- Trích dẫn\n\n| A | B |\n|---|---|\n| 1 | 2 |\n")
	ast, err := s.convertMarkdown(context.Background(), input, false)
	if err != nil {
		t.Fatal(err)
	}
	if !json.Valid(ast) || !bytes.Contains(ast, []byte("Math")) || !bytes.Contains(ast, []byte("Table")) {
		t.Fatalf("lost structure: %s", ast)
	}
	md, err := s.convertMarkdown(context.Background(), ast, true)
	if err != nil {
		t.Fatal(err)
	}
	for _, text := range []string{"Đề tài", "**Mẫu**", "$x^2$", "Dữ liệu", "Trích dẫn"} {
		if !bytes.Contains(md, []byte(text)) {
			t.Fatalf("lost %s: %s", text, md)
		}
	}
	external, err := s.convertMarkdown(context.Background(), []byte("![test]("+server.URL+"/file.png)"), false)
	if err != nil || !bytes.Contains(external, []byte(server.URL)) || fetched.Load() {
		t.Fatalf("external image must remain a reference: %s %v", external, err)
	}
	if _, err := s.convertMarkdown(context.Background(), external, true); err == nil || fetched.Load() {
		t.Fatal("unexpected external export")
	}
}

func TestMarkdownRejectsMalformedInput(t *testing.T) {
	s := newWordService()
	defer s.cancelAll()
	for _, input := range [][]byte{nil, {0xff}, []byte("{}"), []byte("null")} {
		if _, err := s.convertMarkdown(context.Background(), input, true); err == nil {
			t.Fatal("accepted invalid AST")
		}
	}
}
