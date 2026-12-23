package service

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"container/list"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
)

// Where each line of document.tex was typeset. XeLaTeX records it with
// -synctex=1; the renderer uses it to line a draft block up with the PDF.
type positionsKey struct{}

const (
	maxSynctexBytes     = 128 << 20
	maxPositionEntries  = 32
	maxPositionBytes    = 32 << 20
	maxPositionsPerFile = 60_000
	maxRecordsPerPage   = 200_000
	furnitureGap        = 24 // points between the text and a running head or page number
)

// linePosition is [source line, page, baseline from the top of the page in PDF points].
type linePosition [3]float64

// How well a record tells where a line was typeset, best first.
const (
	rankText = iota
	rankBox
	rankFurniture
)

var (
	synctexInput  = regexp.MustCompile(`^Input:(\d+):(.*)$`)
	synctexRecord = regexp.MustCompile(`^([\[(vhxkg$])(\d+),(\d+)(?:,-?\d+)?:-?\d+,(-?\d+|=)`)
)

func parseSynctex(reader io.Reader, source string) []linePosition {
	scanner := bufio.NewScanner(io.LimitReader(reader, maxSynctexBytes))
	scanner.Buffer(make([]byte, 64*1024), 1<<20)
	type place struct {
		page int
		y    float64
		rank int
	}
	type record struct {
		number int
		y      float64
		rank   int
	}
	found := map[int]place{}
	var records []record // of the current page
	finishPage := func(page int, unit float64) {
		markPageFurniture(len(records), unit,
			func(i int) (float64, bool) { return records[i].y, records[i].rank == rankText },
			func(i int) { records[i].rank = rankFurniture })
		for _, r := range records {
			old, seen := found[r.number]
			if !seen && len(found) >= maxPositionsPerFile {
				continue
			}
			if !seen || r.rank < old.rank || (r.rank == old.rank && old.page == page && r.y < old.y) {
				found[r.number] = place{page, r.y, r.rank}
			}
		}
		records = records[:0]
	}
	tag, page, lastY := "", 0, 0.0
	unit, offset := 1.0, 4736286.0 // one inch, TeX's page origin
	for scanner.Scan() {
		line := scanner.Text()
		if line == "" {
			continue
		}
		switch {
		case line[0] == 'I':
			if m := synctexInput.FindStringSubmatch(line); m != nil && tag == "" && baseName(m[2]) == source {
				tag = m[1]
			}
			continue
		case line[0] == '{':
			page, _ = strconv.Atoi(line[1:])
			continue
		case line[0] == '}':
			finishPage(page, unit)
			page = 0
			continue
		case strings.HasPrefix(line, "Unit:"):
			if value, err := strconv.ParseFloat(line[5:], 64); err == nil && value > 0 {
				unit = value
			}
			continue
		case strings.HasPrefix(line, "Y Offset:"):
			if value, err := strconv.ParseFloat(line[9:], 64); err == nil {
				offset = value
			}
			continue
		}
		if page == 0 {
			continue
		}
		m := synctexRecord.FindStringSubmatch(line)
		if m == nil {
			continue
		}
		if m[4] != "=" { // "=" repeats the previous vertical coordinate
			lastY, _ = strconv.ParseFloat(m[4], 64)
		}
		number, _ := strconv.Atoi(m[3])
		if m[2] != tag || number < 1 {
			continue
		}
		// A paragraph's boxes carry the line where it ends; the glue and
		// kerns inside carry the line they were typed on, so prefer those.
		rank := rankText
		if strings.Contains("[(vh", m[1]) {
			rank = rankBox
		}
		if len(records) < maxRecordsPerPage {
			records = append(records, record{number, lastY, rank})
		}
	}
	result := make([]linePosition, 0, len(found))
	for number, at := range found {
		points := (at.y*unit + offset) / 65536 / 72.27 * 72
		result = append(result, linePosition{float64(number), float64(at.page), math.Round(points*10) / 10})
	}
	slices.SortFunc(result, func(a, b linePosition) int { return int(a[0] - b[0]) })
	return result
}

// markPageFurniture finds the running head and page number. TeX sets them while
// it is reading some later line, so they carry a line that is not theirs. They
// stand apart from the text at the top or bottom of the page.
func markPageFurniture(count int, unit float64, at func(int) (float64, bool), mark func(int)) {
	var heights []float64
	for i := range count {
		if y, text := at(i); text {
			heights = append(heights, y)
		}
	}
	slices.Sort(heights)
	heights = slices.Compact(heights)
	if len(heights) < 3 {
		return
	}
	last := len(heights) - 1
	gap := furnitureGap * 65536 * 72.27 / 72 / unit
	top := heights[1]-heights[0] >= gap
	bottom := heights[last]-heights[last-1] >= gap
	for i := range count {
		if y, text := at(i); text && ((top && y == heights[0]) || (bottom && y == heights[last])) {
			mark(i)
		}
	}
}

// SyncTeX writes native separators, which filepath.Base only knows on Windows.
func baseName(path string) string {
	return path[strings.LastIndexAny(path, `/\`)+1:]
}

// recordPositions keeps the compressed SyncTeX data; reading it can take longer
// than the rest of the work after typesetting, so that waits until the
// renderer asks. Best effort: a PDF without positions is still a valid PDF.
func recordPositions(ctx context.Context, directory string) {
	out, ok := ctx.Value(positionsKey{}).(*[]byte)
	if !ok {
		return
	}
	path := filepath.Join(directory, "document.synctex.gz")
	if info, err := os.Stat(path); err == nil && info.Size() <= maxPositionBytes {
		*out, _ = os.ReadFile(path)
	}
}

func positionsJSON(compressed []byte) []byte {
	reader, err := gzip.NewReader(bytes.NewReader(compressed))
	if err != nil {
		return nil
	}
	defer reader.Close()
	positions := parseSynctex(reader, "document.tex")
	if len(positions) == 0 {
		return nil
	}
	data, _ := json.Marshal(map[string]any{"lines": positions})
	return data
}

// positionStore holds SyncTeX data of recent PDFs, bounded by count and bytes.
type positionStore struct {
	mu      sync.Mutex
	order   *list.List
	entries map[string]*list.Element
	bytes   int
}

type positionEntry struct {
	key    string
	size   int
	decode func() []byte // reads the SyncTeX data once, on first use
}

func newPositionStore() *positionStore {
	return &positionStore{order: list.New(), entries: map[string]*list.Element{}}
}

// The PDF's own digest is the key, so every cached or shared copy finds it.
func pdfDigest(pdf []byte) string {
	sum := sha256.Sum256(pdf)
	return hex.EncodeToString(sum[:])
}

func (p *positionStore) put(key string, compressed []byte) {
	if len(compressed) == 0 {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if old := p.entries[key]; old != nil {
		p.removeLocked(old)
	}
	entry := &positionEntry{key: key, size: len(compressed), decode: sync.OnceValue(func() []byte { return positionsJSON(compressed) })}
	p.entries[key] = p.order.PushBack(entry)
	p.bytes += entry.size
	for p.order.Len() > maxPositionEntries || p.bytes > maxPositionBytes {
		p.removeLocked(p.order.Front())
	}
}

func (p *positionStore) removeLocked(element *list.Element) {
	entry := p.order.Remove(element).(*positionEntry)
	delete(p.entries, entry.key)
	p.bytes -= entry.size
}

func (p *positionStore) get(key string) []byte {
	p.mu.Lock()
	element := p.entries[key]
	if element == nil {
		p.mu.Unlock()
		return nil
	}
	p.order.MoveToBack(element)
	p.mu.Unlock()
	return element.Value.(*positionEntry).decode()
}

func (s *Service) positions(w http.ResponseWriter, r *http.Request) {
	data := s.latex.positions.get(r.PathValue("digest"))
	if data == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Không có vị trí dòng cho PDF này."})
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(data)
}
