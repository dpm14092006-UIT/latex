package service

import (
	"os"
	"path/filepath"
	"testing"
)

func TestFindXeLatexCacheFollowsEnvironmentAndMissingFiles(t *testing.T) {
	directory := t.TempDir()
	first := filepath.Join(directory, executableName("xelatex-first"))
	second := filepath.Join(directory, executableName("xelatex-second"))
	for _, path := range []string{first, second} {
		if err := os.WriteFile(path, []byte("stub"), 0o755); err != nil {
			t.Fatal(err)
		}
	}

	t.Setenv("XELATEX_PATH", first)
	if got, err := findXeLatex(); err != nil || got != first {
		t.Fatalf("findXeLatex() = %q, %v; want %q", got, err, first)
	}
	if got, err := findXeLatex(); err != nil || got != first {
		t.Fatalf("cached findXeLatex() = %q, %v; want %q", got, err, first)
	}

	t.Setenv("XELATEX_PATH", second)
	if got, err := findXeLatex(); err != nil || got != second {
		t.Fatalf("findXeLatex() after env change = %q, %v; want %q", got, err, second)
	}

	if err := os.Remove(second); err != nil {
		t.Fatal(err)
	}
	if got, err := findXeLatex(); err == nil && got == second {
		t.Fatalf("findXeLatex() returned removed executable %q", got)
	}
}
