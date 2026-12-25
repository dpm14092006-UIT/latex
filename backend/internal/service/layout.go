package service

import (
	"context"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

type layoutKey struct{}

func layoutValue(ctx context.Context) string {
	if out, ok := ctx.Value(layoutKey{}).(*string); ok {
		return *out
	}
	return ""
}

// Keep only bounded numeric diagnostics. Never expose log or document contents in headers.
var overfullBox = regexp.MustCompile("Overfull \\\\([hv])box \\(([0-9.]{1,18})pt too (?:wide|high)\\)([^\\r\\n]{0,180})")
var boxLine = regexp.MustCompile("lines? ([0-9]{1,7})(?:--([0-9]{1,7}))?")
var layoutEnvironment = regexp.MustCompile("\\\\(begin|end)\\{(tabular\\*?|longtable|tabularx|table\\*?|equation\\*?|align\\*?|gather\\*?|figure\\*?)\\}")
var missingGlyph = regexp.MustCompile("Missing character: There is no ([^\\x00-\\x7F]) ")

func layoutWarnings(log []byte, source string) string {
	matches := overfullBox.FindAllSubmatch(log, 64)
	lines := strings.Split(source, "\n")
	warnings := missingGlyphs(log, lines)
	if len(matches) == 0 {
		return strings.Join(warnings, ",")
	}
	kinds := make([]string, len(lines))
	var stack []string
	for i, line := range lines {
		for _, m := range layoutEnvironment.FindAllStringSubmatch(line, -1) {
			if m[1] == "begin" {
				kind := "math"
				if strings.HasPrefix(m[2], "tab") || m[2] == "longtable" {
					kind = "table"
				} else if strings.HasPrefix(m[2], "figure") {
					kind = "image"
				}
				stack = append(stack, kind)
			}
			if len(stack) > 0 {
				kinds[i] = stack[len(stack)-1]
				if m[1] == "end" {
					stack = stack[:len(stack)-1]
				}
			}
		}
		if kinds[i] == "" && len(stack) > 0 {
			kinds[i] = stack[len(stack)-1]
		}
		if strings.Contains(line, "\\includegraphics") {
			kinds[i] = "image"
		} else if strings.Contains(line, "\\[") || strings.Contains(line, "\\]") || strings.Contains(line, "$$") {
			kinds[i] = "math"
		}
	}
	for _, m := range matches {
		if len(warnings) == 64 {
			break
		}
		size, err := strconv.ParseFloat(string(m[2]), 64)
		if err != nil || size <= 0 {
			continue
		}
		kind := "box"
		start := 0
		if loc := boxLine.FindSubmatch(m[3]); loc != nil {
			start, _ = strconv.Atoi(string(loc[1]))
			end, _ := strconv.Atoi(string(loc[2]))
			for i := start - 1; i >= 0 && i < len(kinds) && i < min(max(start, end), start+128); i++ {
				// A paragraph following display math can start on the line
				// that closed the equation. Prefer its own object in that span.
				if i == start-1 && end > start && strings.HasPrefix(strings.TrimSpace(lines[i]), "\\end{") {
					continue
				}
				if kinds[i] != "" {
					kind = kinds[i]
					start = i + 1
					break
				}
			}
		}
		warnings = append(warnings, kind+":"+string(m[1])+":"+string(m[2])+":"+strconv.Itoa(start))
	}
	return strings.Join(warnings, ",")
}

// missingGlyphs lists the characters the document fonts could not print. TeX
// only notes them in the log, and the PDF silently lacks them.
func missingGlyphs(log []byte, lines []string) []string {
	var warnings []string
	seen := map[rune]bool{}
	for _, m := range missingGlyph.FindAllSubmatch(log, -1) {
		glyph, _ := utf8.DecodeRune(m[1])
		if glyph == utf8.RuneError || !unicode.IsGraphic(glyph) || unicode.Is(unicode.Variation_Selector, glyph) || seen[glyph] {
			continue
		}
		seen[glyph] = true
		line := 0
		for i, text := range lines {
			if strings.ContainsRune(text, glyph) {
				line = i + 1
				break
			}
		}
		warnings = append(warnings, fmt.Sprintf("glyph:u:%X:%d", glyph, line))
		if len(warnings) == 16 {
			break
		}
	}
	return warnings
}
