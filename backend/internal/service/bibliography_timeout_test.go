package service

import (
	"testing"
	"time"
)

func TestBibliographyTimeout(t *testing.T) {
	for _, tc := range []struct {
		program, platform string
		want              time.Duration
	}{
		{"biber", "windows", 2 * time.Minute},
		{"bibtex", "windows", maxTexCommandTime},
		{"biber", "darwin", maxTexCommandTime},
		{"biber", "linux", maxTexCommandTime},
	} {
		if got := bibliographyTimeout(tc.program, tc.platform); got != tc.want {
			t.Errorf("%s on %s: got %v, want %v", tc.program, tc.platform, got, tc.want)
		}
	}
}
