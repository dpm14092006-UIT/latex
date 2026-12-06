//go:build windows

package service

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestTexLiveCandidatesListNewestYearFirst(t *testing.T) {
	drive := t.TempDir()
	for _, name := range []string{"2024", "2026", "texmf-local"} {
		if err := os.MkdirAll(filepath.Join(drive, "texlive", name), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	got := texLiveXeLatexCandidates(drive)
	want := []string{
		filepath.Join(drive, "texlive", "2026", "bin", "windows", "xelatex.exe"),
		filepath.Join(drive, "texlive", "2026", "bin", "win32", "xelatex.exe"),
		filepath.Join(drive, "texlive", "2024", "bin", "windows", "xelatex.exe"),
		filepath.Join(drive, "texlive", "2024", "bin", "win32", "xelatex.exe"),
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("texLiveXeLatexCandidates() = %v; want %v", got, want)
	}
}
