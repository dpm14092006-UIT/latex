package service

import (
	"bytes"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
)

// restrictTexFileAccess pins TeX Live's write restriction (kpathsea reads it
// from the environment): "p" refuses absolute paths, ".." and dot files for
// \openout, so a user texmf.cnf cannot loosen it. Reading keeps the
// distribution default because drivers open fonts by full path. TeX children
// inherit the backend's environment; MiKTeX ignores the variable.
func restrictTexFileAccess() {
	_ = os.Setenv("openout_any", "p")
}

// biberConfig is a minimal configuration outside every work directory.
// Passing it explicitly stops Biber from loading a biber.conf that a document
// wrote into its own directory, which could redirect Biber's output.
var biberConfig struct {
	sync.Mutex
	path string
}

const biberConfigXML = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<config>\n  <mincrossrefs>2</mincrossrefs>\n</config>\n"

func biberConfigPath() (string, error) {
	biberConfig.Lock()
	defer biberConfig.Unlock()
	// The stale-folder sweep of a later session may have removed it.
	if _, err := os.Stat(biberConfig.path); err == nil {
		return biberConfig.path, nil
	}
	directory, err := os.MkdirTemp("", "vietlatex-biber-")
	if err != nil {
		return "", err
	}
	path := filepath.Join(directory, "biber.conf")
	if err := os.WriteFile(path, []byte(biberConfigXML), 0o600); err != nil {
		return "", err
	}
	biberConfig.path = path
	return path, nil
}

// rejectRemoteBibliography refuses bibliography sources Biber would download
// (\addbibresource[location=remote]); compiling must not reach the network.
func rejectRemoteBibliography(directory string) error {
	data, err := os.ReadFile(filepath.Join(directory, "document.bcf"))
	if err != nil {
		return nil
	}
	if bytes.Contains(data, []byte(`location="remote"`)) {
		return appError(http.StatusUnprocessableEntity, "Tài liệu tham khảo tải từ mạng (location=remote) không được hỗ trợ. Hãy thêm tệp .bib vào dự án.")
	}
	return nil
}

// preferTexOnPath puts the directory of the XeLaTeX the backend uses first on
// PATH, as Electron does on macOS. A backend started right after installing
// TeX still has the old PATH, and TeX runs helpers such as rungs or mktex*
// by name; they must come from the same distribution.
func preferTexOnPath() {
	xelatex, err := findXeLatex()
	if err != nil || !filepath.IsAbs(xelatex) {
		return
	}
	directory := filepath.Dir(xelatex)
	current := os.Getenv("PATH")
	for _, entry := range filepath.SplitList(current) {
		if sameDirectory(entry, directory) {
			return
		}
	}
	if current == "" {
		_ = os.Setenv("PATH", directory)
		return
	}
	_ = os.Setenv("PATH", directory+string(os.PathListSeparator)+current)
}

func sameDirectory(a, b string) bool {
	a, b = filepath.Clean(a), filepath.Clean(b)
	if runtime.GOOS == "windows" {
		return strings.EqualFold(a, b)
	}
	return a == b
}
