package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func hashOf(data []byte) string {
	digest := sha256.Sum256(data)
	return hex.EncodeToString(digest[:])
}

func TestCompileAsksForNamedFilesOnce(t *testing.T) {
	service := New("token")
	defer service.CancelActiveCompiles()
	picture := []byte("\x89PNG\r\n\x1a\nrest")
	compiles := 0
	service.latex.compileFn = func(_ context.Context, latex string, files []fileAsset) ([]byte, error) {
		compiles++
		directory := t.TempDir()
		if err := service.latex.writeCompileInputs(directory, latex, files); err != nil {
			return nil, err
		}
		for name, want := range map[string][]byte{"image-1.png": picture, "data/a.csv": []byte("a,b")} {
			if got, err := os.ReadFile(filepath.Join(directory, filepath.FromSlash(name))); err != nil || !bytes.Equal(got, want) {
				t.Errorf("%s: %q, %v", name, got, err)
			}
		}
		return []byte("%PDF-"), nil
	}
	send := func(method, path string, body []byte) *httptest.ResponseRecorder {
		request := httptest.NewRequest(method, path, bytes.NewReader(body))
		request.Header.Set("X-Vietlatex-Token", "token")
		recorder := httptest.NewRecorder()
		service.Handler().ServeHTTP(recorder, request)
		return recorder
	}
	compile := func(latex string) *httptest.ResponseRecorder {
		body, _ := json.Marshal(map[string]any{
			"latex":  latex,
			"images": []map[string]string{{"filename": "image-1.png", "data": "file:" + hashOf(picture)}},
			"assets": []map[string]string{{"filename": "data/a.csv", "data": "YSxi"}, {"filename": "copy.png", "data": "file:" + hashOf(picture)}},
		})
		return send(http.MethodPost, "/api/compile", body)
	}

	answer := compile("one")
	var missing struct{ Missing []string }
	if err := json.Unmarshal(answer.Body.Bytes(), &missing); err != nil || answer.Code != http.StatusConflict || len(missing.Missing) != 1 || missing.Missing[0] != hashOf(picture) {
		t.Fatalf("status %d, %s", answer.Code, answer.Body)
	}
	if got := send(http.MethodPut, "/api/files/"+hashOf(picture), []byte("other bytes")); got.Code != http.StatusBadRequest {
		t.Errorf("wrong bytes: status %d", got.Code)
	}
	if got := send(http.MethodPut, "/api/files/..%2Fx", picture); got.Code != http.StatusBadRequest {
		t.Errorf("bad hash: status %d", got.Code)
	}
	if got := send(http.MethodPut, "/api/files/"+hashOf(picture), make([]byte, maxOneAssetBytes+1)); got.Code != http.StatusRequestEntityTooLarge {
		t.Errorf("large file: status %d", got.Code)
	}
	if got := compile("one"); got.Code != http.StatusConflict {
		t.Errorf("refused files must not count as sent: status %d", got.Code)
	}
	if got := send(http.MethodPut, "/api/files/"+hashOf(picture), picture); got.Code != http.StatusNoContent {
		t.Fatalf("status %d, %s", got.Code, got.Body)
	}
	for _, latex := range []string{"one", "two", "two"} {
		if got := compile(latex); got.Code != http.StatusOK {
			t.Fatalf("status %d, %s", got.Code, got.Body)
		}
	}
	if compiles != 2 {
		t.Errorf("compiled %d times, want 2", compiles)
	}
	// A finished PDF needs no files, even after they are gone.
	directory := service.latex.files.directory
	if err := os.RemoveAll(directory); err != nil {
		t.Fatal(err)
	}
	if got := compile("two"); got.Code != http.StatusOK {
		t.Errorf("cached: status %d", got.Code)
	}
	if got := compile("three"); got.Code != http.StatusConflict {
		t.Errorf("files removed from disk: status %d", got.Code)
	}
	if got := send(http.MethodPut, "/api/files/"+hashOf(picture), picture); got.Code != http.StatusNoContent {
		t.Errorf("sent again: status %d", got.Code)
	}
	service.CancelActiveCompiles()
	if _, err := os.Stat(directory); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("files left after closing: %v", err)
	}
}

func TestNamedFilesKeepTheLimits(t *testing.T) {
	store := newFileStore()
	defer store.close()
	put := func(data []byte) string {
		if err := store.put(hashOf(data), bytes.NewReader(data)); err != nil {
			t.Fatal(err)
		}
		return "file:" + hashOf(data)
	}
	images := func(data string) []encodedAsset {
		files := []encodedAsset{{Filename: "image-1.png", Data: data}}
		store.attach(files)
		return files
	}
	if _, err := validateImages(images(put([]byte("not a picture")))); statusOf(t, err) != http.StatusBadRequest {
		t.Errorf("wrong format: %v", err)
	}
	if _, err := validateImages(images(put(append([]byte("\x89PNG\r\n\x1a\n"), make([]byte, maxDocumentImage)...)))); statusOf(t, err) != http.StatusRequestEntityTooLarge {
		t.Errorf("large picture: %v", err)
	}
	var assets []encodedAsset
	for _, name := range []string{"a", "b", "c"} {
		assets = append(assets, encodedAsset{Filename: name + ".txt", Data: put([]byte(strings.Repeat(name, 9<<20)))})
	}
	store.attach(assets)
	if _, err := validateAssets(assets); statusOf(t, err) != http.StatusRequestEntityTooLarge {
		t.Errorf("27 MB of files: %v", err)
	}
	if _, err := validateAssets(assets[:2]); err != nil {
		t.Errorf("18 MB of files: %v", err)
	}
}

func TestFileStoreDropsTheLeastUsed(t *testing.T) {
	store := newFileStore()
	defer store.close()
	store.limit = 10
	for _, data := range []string{"aaaa", "bbbb", "cccc"} {
		if data == "cccc" && store.get(hashOf([]byte("aaaa"))) == nil {
			t.Fatal("the first file must still be there")
		}
		if err := store.put(hashOf([]byte(data)), strings.NewReader(data)); err != nil {
			t.Fatal(err)
		}
	}
	files := []encodedAsset{{Data: "file:" + hashOf([]byte("aaaa"))}, {Data: "file:" + hashOf([]byte("bbbb"))}, {Data: "file:" + hashOf([]byte("cccc"))}}
	if missing := store.attach(files); len(missing) != 1 || missing[0] != hashOf([]byte("bbbb")) {
		t.Errorf("missing %v", missing)
	}
	entries, err := os.ReadDir(store.directory)
	if bytes, count := store.stats(); err != nil || len(entries) != 2 || bytes != 8 || count != 2 {
		t.Errorf("%d files on disk, %d bytes, %d known, %v", len(entries), bytes, count, err)
	}
}
