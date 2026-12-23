package service

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestNormalizeDOI(t *testing.T) {
	for input, want := range map[string]string{
		" https://doi.org/10.1109/5.771073 ": "10.1109/5.771073",
		"doi:10.1000/xyz":                    "10.1000/xyz",
		"http://dx.doi.org/10.1000/abc":      "10.1000/abc",
	} {
		if got := normalizeDOI(input); got != want {
			t.Fatalf("normalizeDOI(%q) = %q, want %q", input, got, want)
		}
	}
}

func TestLookupDOIRejectsInvalidInputWithoutNetwork(t *testing.T) {
	for _, input := range []string{"", "not-a-doi", "10.1/short", "10.1000/a b", "https://evil.example/10.1000/x"} {
		_, err := lookupDOI(context.Background(), input)
		var serviceErr *serviceError
		if !errors.As(err, &serviceErr) || serviceErr.status != http.StatusBadRequest {
			t.Fatalf("lookupDOI(%q) = %v, want 400", input, err)
		}
	}
}

type roundTripper func(*http.Request) (*http.Response, error)

func (f roundTripper) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestLookupDOIPrintYear(t *testing.T) {
	previousClient, previousWait := doiClient, crossrefExtraWait
	t.Cleanup(func() { doiClient, crossrefExtraWait = previousClient, previousWait })
	const online = `@article{Doe_2020, title={T}, year={2020}}`
	record := func(padding int) string {
		return `{"message":{"type":"journal-article","reference":"` + strings.Repeat("x", padding) + `","published-print":{"date-parts":[[2021]]}}}`
	}
	for _, test := range []struct {
		name, crossref string
		hang           bool
		want           string
	}{
		{"small record", record(0), false, "2021"},
		{"record with many references", record(1 << 20), false, "2021"},
		{"oversized record", record(maxCrossrefBytes), false, "2020"},
		{"silent Crossref", "", true, "2020"},
	} {
		t.Run(test.name, func(t *testing.T) {
			crossrefExtraWait = 10 * time.Second
			if test.hang {
				crossrefExtraWait = 20 * time.Millisecond
			}
			doiClient = &http.Client{Transport: roundTripper(func(r *http.Request) (*http.Response, error) {
				body := online
				if r.URL.Host == "api.crossref.org" {
					if test.hang {
						<-r.Context().Done()
						return nil, r.Context().Err()
					}
					body = test.crossref
				}
				return &http.Response{StatusCode: http.StatusOK, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(body)), Request: r}, nil
			})}
			got, err := lookupDOI(t.Context(), "10.1000/x")
			if err != nil || !strings.Contains(got, "Doe_"+test.want) || !strings.Contains(got, "year={"+test.want+"}") {
				t.Fatalf("got %q, %v; want year %s", got, err, test.want)
			}
		})
	}
}

func TestWordCitationCSL(t *testing.T) {
	if wordCitationCSL("authoryear") != "" {
		t.Fatal("author–year keeps Pandoc's default style")
	}
	for _, style := range []string{"unsrt", "ieee", "plain", "apa"} {
		csl := wordCitationCSL(style)
		if !strings.Contains(csl, "<style") || strings.Contains(csl, "__SORT__") {
			t.Fatalf("style %s produced an invalid CSL", style)
		}
	}
	if !strings.Contains(wordCitationCSL("plain"), `<key macro="author"/>`) {
		t.Fatal("plain numbering must sort the bibliography by author")
	}
}
