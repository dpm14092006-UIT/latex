package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

// Commands that read .aux/.toc data back and need another pass: the \ref
// family (\autoref, \cref, \nameref, \hyperref[...], but not \href), the
// \cite family and lists. Longtable also reads column widths from .aux;
// stopping after its first pass can leave rules only a few points wide.
// A match only lets the next pass start early; needsAnotherPass finds the
// commands that sit in a class, a package or an included file.
var rerunPattern = regexp.MustCompile(`\\(?:(?:ref|[a-zA-Z]*[a-gi-zA-Z]ref|[a-zA-Z]*cite[a-zA-Z]*|tableofcontents|listof[a-zA-Z]+|bibliography)\b|begin\s*\{\s*longtable\s*\})`)

// "Rerun to get cross-references right" is left out: a first pass logs it for
// every \label, and a \ref that needs one is also reported as undefined.
var rerunLogPattern = regexp.MustCompile(`There were undefined references|Rerun LaTeX|Rerun to get (?:[^c]|c[^r])`)

// Upper bound on XeLaTeX passes for one document; guards against packages
// whose auxiliary output never settles.
const maxXeLatexPasses = 4

// texRun drives the XeLaTeX passes for one document directory, using warm
// processes when available and pre-starting the next pass while one runs.
type texRun struct {
	ctx       context.Context
	source    string
	directory string
	first     *warmTeX
	next      *warmTeX
	passes    int // of the current attempt
	total     int // including an attempt that was reset
	// bibliography fingerprints the input of the .bbl now in the directory.
	bibliography string
}

func (r *texRun) close() {
	for _, warm := range []*warmTeX{r.first, r.next} {
		if warm != nil {
			warm.discard()
		}
	}
	r.first, r.next = nil, nil
}

// cleanup stops leftover warm processes before removing the work directory.
// Windows refuses to delete a directory that is a live process's working
// directory, so removing it first leaked the directory whenever a pass failed
// or was cancelled after the next pass had been prestarted.
func (r *texRun) cleanup() {
	r.close()
	if r.directory != "" {
		_ = removeWorkDirectory(r.directory)
	}
}

// reset empties the work directory so the document can be compiled again
// without anything an earlier attempt left there.
func (r *texRun) reset() error {
	r.close()
	r.passes, r.bibliography = 0, ""
	entries, err := os.ReadDir(r.directory)
	for _, entry := range entries {
		err = errors.Join(err, removeWorkDirectory(filepath.Join(r.directory, entry.Name())))
	}
	return err
}

// pass runs one -no-pdf XeLaTeX pass. prestart spawns the following pass's
// process in the same directory so its startup overlaps this pass.
func (r *texRun) pass(prestart bool) error {
	r.passes++
	r.total++
	warm := r.first
	r.first = nil
	if warm == nil {
		warm, r.next = r.next, nil
	}
	if prestart && warmEnabled() {
		if next, err := spawnWarmXeLatex(r.directory); err == nil {
			r.next = next
		}
	}
	if warm != nil {
		if err := warm.run(r.ctx, maxTexCommandTime); !errors.Is(err, errWarmUnavailable) {
			return err
		}
	}
	return runXeLatex(r.ctx, r.source, r.directory)
}

// typeset runs -no-pdf passes (skipping font embedding) until the auxiliary
// files settle, then converts the final XDV to PDF once.
func (r *texRun) typeset(latex string, seed *auxSeed) error {
	before := auxiliaryFiles{}
	if seed != nil {
		if err := seed.write(r.directory); err != nil {
			return appError(http.StatusInternalServerError, "Không ghi được tệp phụ trợ LaTeX tạm.")
		}
		before, r.bibliography = seed.files, seed.bibliography
	}
	// Seeded runs usually settle at once, so they do not start a second process.
	expectMore := seed == nil && rerunPattern.MatchString(latex)
	if err := r.pass(expectMore); err != nil {
		return err
	}
	for r.passes < maxXeLatexPasses {
		if err := r.runBibliography(); err != nil {
			return err
		}
		after, err := readAuxiliaryFiles(r.directory)
		if err != nil {
			return appError(http.StatusInternalServerError, "Không đọc được tệp phụ trợ LaTeX.")
		}
		if after.equal(before) || (seed == nil && r.passes == 1 && !expectMore && !r.needsAnotherPass(after)) {
			break
		}
		before = after
		if err := r.pass(r.passes+1 < maxXeLatexPasses); err != nil {
			return err
		}
	}
	if r.next != nil {
		r.next.discard()
		r.next = nil
	}
	return runXdvipdfmx(r.ctx, r.directory)
}

// needsAnotherPass reports whether a first pass without earlier auxiliary
// files left something only the next pass can show: a table of contents, PDF
// bookmarks, a bibliography, TikZ page positions or unresolved references.
func (r *texRun) needsAnotherPass(files auxiliaryFiles) bool {
	for name, data := range files {
		if strings.HasSuffix(strings.ToLower(name), ".aux") {
			if bytes.Contains(data, []byte(`\pgfsyspdfmark`)) {
				return true
			}
		} else if len(data) > 0 {
			return true
		}
	}
	log, err := os.ReadFile(filepath.Join(r.directory, "document.log"))
	return err == nil && rerunLogPattern.Match(log)
}

// runBibliography runs BibTeX or Biber when the pass asked for a bibliography
// that differs from the one already in the directory.
func (r *texRun) runBibliography() error {
	fingerprint, err := bibliographyFingerprint(r.directory)
	if err != nil {
		return appError(http.StatusInternalServerError, "Không đọc được dữ liệu tài liệu tham khảo tạm.")
	}
	if fingerprint == "" || fingerprint == r.bibliography {
		return nil
	}
	if err := runBibtex(r.ctx, r.directory); err != nil {
		return err
	}
	r.bibliography = fingerprint
	return nil
}

// bibliographyFingerprint covers everything BibTeX or Biber reads: Biber's
// control file, or the citation lines of the .aux files, plus every .bib and
// .bst file. It is empty when the document has no bibliography.
func bibliographyFingerprint(directory string) (string, error) {
	hash := sha256.New()
	requested := false
	err := walkWorkFiles(directory, func(name, path string) error {
		switch strings.ToLower(filepath.Ext(name)) {
		case ".bcf":
			requested = true
		case ".bib", ".bst":
		case ".aux":
			data, err := os.ReadFile(path)
			if err != nil {
				return err
			}
			for line := range bytes.Lines(data) {
				if slices.ContainsFunc([]string{`\citation{`, `\bibdata{`, `\bibstyle{`, `\@input{`}, func(prefix string) bool { return bytes.HasPrefix(line, []byte(prefix)) }) {
					requested = requested || bytes.HasPrefix(line, []byte(`\bibdata{`))
					writeHashField(hash, line)
				}
			}
			return nil
		default:
			return nil
		}
		writeHashField(hash, []byte(name))
		file, err := os.Open(path)
		if err != nil {
			return err
		}
		defer file.Close()
		_, err = io.Copy(hash, file)
		return err
	})
	if err != nil || !requested {
		return "", err
	}
	return string(hash.Sum(nil)), nil
}
