package service

import (
	"bytes"
	"container/list"
	"crypto/sha256"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
)

// TeX reads these files back on the next pass. A document is settled once a
// pass writes exactly what it read.
var auxiliaryExtensions = map[string]bool{".aux": true, ".toc": true, ".lof": true, ".lot": true, ".lol": true, ".loa": true, ".tdo": true, ".out": true, ".nav": true, ".snm": true, ".bbl": true}

const (
	maxAuxSeeds     = 8
	maxAuxSeedBytes = 4 << 20
)

// auxiliaryFiles maps slash-separated paths in a work directory to contents.
type auxiliaryFiles map[string][]byte

func (a auxiliaryFiles) equal(b auxiliaryFiles) bool { return maps.EqualFunc(a, b, bytes.Equal) }

func (a auxiliaryFiles) size() int {
	total := 0
	for _, data := range a {
		total += len(data)
	}
	return total
}

func readAuxiliaryFiles(directory string) (auxiliaryFiles, error) {
	files := auxiliaryFiles{}
	err := walkWorkFiles(directory, func(name, path string) error {
		if !auxiliaryExtensions[strings.ToLower(filepath.Ext(name))] {
			return nil
		}
		data, err := os.ReadFile(path)
		files[name] = data
		return err
	})
	return files, err
}

func walkWorkFiles(directory string, visit func(name, path string) error) error {
	return filepath.WalkDir(directory, func(path string, entry fs.DirEntry, err error) error {
		if err != nil || !entry.Type().IsRegular() {
			return err
		}
		name, err := filepath.Rel(directory, path)
		if err != nil {
			return err
		}
		return visit(filepath.ToSlash(name), path)
	})
}

// auxSeed is what a successful compile left for the next one. Starting from it,
// an edit that moves no label, heading or citation settles in a single pass.
type auxSeed struct {
	files        auxiliaryFiles
	bibliography string // fingerprint of the BibTeX/Biber input behind the .bbl
}

func (s *auxSeed) write(directory string) error {
	for name, data := range s.files {
		path := filepath.Join(directory, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			return err
		}
		if err := os.WriteFile(path, data, 0o600); err != nil {
			return err
		}
	}
	return nil
}

// auxSeedKey groups edits of one document: auxiliary files are only reused
// under the same preamble, classes, packages and asset names. Two documents
// may share a key; a wrong seed costs a pass but cannot change the result.
func auxSeedKey(latex string, files []fileAsset) string {
	hash := sha256.New()
	preamble, _, _ := strings.Cut(latex, `\begin{document}`)
	writeHashField(hash, []byte(preamble))
	for _, file := range slices.SortedFunc(slices.Values(files), func(a, b fileAsset) int { return strings.Compare(a.filename, b.filename) }) {
		writeHashField(hash, []byte(file.filename))
		switch strings.ToLower(filepath.Ext(file.filename)) {
		case ".sty", ".cls", ".bst":
			if file.stored != nil {
				writeHashField(hash, []byte(file.stored.hash))
			} else {
				writeHashField(hash, file.data)
			}
		}
	}
	return string(hash.Sum(nil))
}

type auxSeedEntry struct {
	key  string
	seed *auxSeed
}

// auxSeedStore keeps the most recently used seeds in memory only.
type auxSeedStore struct {
	mu      sync.Mutex
	order   *list.List
	entries map[string]*list.Element
	reused  int
}

func newAuxSeedStore() *auxSeedStore {
	return &auxSeedStore{order: list.New(), entries: map[string]*list.Element{}}
}

func (s *auxSeedStore) get(key string) *auxSeed {
	s.mu.Lock()
	defer s.mu.Unlock()
	element := s.entries[key]
	if element == nil {
		return nil
	}
	s.order.MoveToBack(element)
	s.reused++
	return element.Value.(*auxSeedEntry).seed
}

// put replaces the seed of key; nil only forgets it.
func (s *auxSeedStore) put(key string, seed *auxSeed) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if old := s.entries[key]; old != nil {
		s.order.Remove(old)
		delete(s.entries, key)
	}
	if seed == nil || seed.files.size() > maxAuxSeedBytes {
		return
	}
	s.entries[key] = s.order.PushBack(&auxSeedEntry{key, seed})
	if s.order.Len() > maxAuxSeeds {
		oldest := s.order.Front()
		s.order.Remove(oldest)
		delete(s.entries, oldest.Value.(*auxSeedEntry).key)
	}
}

func (s *auxSeedStore) stats() (entries, reused int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.order.Len(), s.reused
}
