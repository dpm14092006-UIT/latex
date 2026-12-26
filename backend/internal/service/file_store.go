package service

import (
	"container/list"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sync"
)

// More than one document of the largest allowed size.
const maxStoredFileBytes = 96 << 20

var storedNamePattern = regexp.MustCompile(`^file:([0-9a-f]{64})$`)

// fileStore keeps pictures and attached files on disk by their SHA-256, so a
// request can name a file instead of carrying it again for every edit.
type fileStore struct {
	mu        sync.Mutex
	directory string
	limit     int64
	used      int64
	order     *list.List
	entries   map[string]*list.Element
	closed    bool
}

type storedFile struct {
	hash string
	size int64
	head []byte // enough to recognise a picture
}

func newFileStore() *fileStore {
	return &fileStore{limit: maxStoredFileBytes, order: list.New(), entries: map[string]*list.Element{}}
}

// storedHash is the hash in a name such as "file:<sha256>", or "".
func storedHash(data string) string {
	if match := storedNamePattern.FindStringSubmatch(data); match != nil {
		return match[1]
	}
	return ""
}

func (s *fileStore) path(hash string) string { return filepath.Join(s.directory, hash) }

// put reads one file to the end and keeps it only if its bytes have this hash.
func (s *fileStore) put(hash string, reader io.Reader) error {
	directory, err := s.folder()
	if err != nil {
		return err
	}
	temporary, err := os.CreateTemp(directory, "new-")
	if err != nil {
		return err
	}
	defer os.Remove(temporary.Name())
	digest, head := sha256.New(), &limitedBuffer{max: 8}
	size, err := io.Copy(io.MultiWriter(temporary, digest, head), reader)
	if closeErr := temporary.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	if hex.EncodeToString(digest.Sum(nil)) != hash {
		return appError(http.StatusBadRequest, "Tệp gửi tới bộ biên dịch bị hỏng trên đường đi.")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return backendStoppingError()
	}
	if err := os.Rename(temporary.Name(), s.path(hash)); err != nil {
		return err
	}
	if known := s.entries[hash]; known != nil {
		s.order.MoveToBack(known)
		return nil
	}
	s.entries[hash] = s.order.PushBack(&storedFile{hash: hash, size: size, head: head.data})
	s.used += size
	for s.used > s.limit && s.order.Len() > 1 {
		s.forget(s.order.Front())
	}
	return nil
}

// folder makes the directory again if a cleaner removed it.
func (s *fileStore) folder() (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return "", backendStoppingError()
	}
	if s.directory == "" {
		created, err := os.MkdirTemp("", "viet-latex-files-")
		s.directory = created
		return created, err
	}
	return s.directory, os.MkdirAll(s.directory, 0o700)
}

// forget must be called with s.mu held.
func (s *fileStore) forget(element *list.Element) {
	file := element.Value.(*storedFile)
	s.order.Remove(element)
	delete(s.entries, file.hash)
	s.used -= file.size
	_ = os.Remove(s.path(file.hash))
}

// get marks the file as used. It answers nil when the file must be sent.
func (s *fileStore) get(hash string) *storedFile {
	s.mu.Lock()
	defer s.mu.Unlock()
	element := s.entries[hash]
	if element == nil {
		return nil
	}
	file := element.Value.(*storedFile)
	if info, err := os.Stat(s.path(hash)); err != nil || info.Size() != file.size {
		s.forget(element)
		return nil
	}
	s.order.MoveToBack(element)
	return file
}

// attach finds the files that are named. It answers the hashes that have to be
// sent first, each once.
func (s *fileStore) attach(lists ...[]encodedAsset) []string {
	var result []string
	seen := map[string]bool{}
	for _, files := range lists {
		for index := range files {
			hash := storedHash(files[index].Data)
			if hash == "" {
				continue
			}
			files[index].stored = s.get(hash)
			if files[index].stored == nil && !seen[hash] {
				seen[hash] = true
				result = append(result, hash)
			}
		}
	}
	return result
}

// copyTo writes a copy: TeX may write to the files of its own directory.
func (s *fileStore) copyTo(hash, target string) error {
	source, err := os.Open(s.path(hash))
	if errors.Is(err, os.ErrNotExist) {
		return missingFilesError([]string{hash})
	}
	if err != nil {
		return err
	}
	defer source.Close()
	copied, err := os.OpenFile(target, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	_, err = io.Copy(copied, source)
	return errors.Join(err, copied.Close())
}

func (s *fileStore) stats() (bytes int64, files int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.used, s.order.Len()
}

func (s *fileStore) close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.closed = true
	if s.directory != "" {
		_ = removeWorkDirectory(s.directory)
	}
}

func missingFilesError(hashes []string) *serviceError {
	err := appError(http.StatusConflict, "Bộ biên dịch chưa có đủ ảnh và tệp kèm theo.")
	err.missing = hashes
	return err
}
