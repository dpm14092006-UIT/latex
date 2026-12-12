package service

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"time"
	"unicode/utf8"
)

// Disabling raw input, implicit figures and metadata parsing keeps user text
// visible in the editor. No extraction, resource embedding or filters.
const markdownDialect = "markdown-smart-raw_html-raw_tex-yaml_metadata_block-pandoc_title_block-implicit_figures-auto_identifiers-header_attributes-raw_attribute"

func (s *Service) markdown(export bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !admitHeavyRequest(w, s.word.queue) {
			return
		}
		defer s.word.queue.leave()
		limit, contentType := int64(maxWordASTBytes), "application/json"
		if export {
			contentType = "text/markdown; charset=utf-8"
		}
		release, ok := s.reserveRequestBody(w, r, limit)
		if !ok {
			return
		}
		defer release()
		data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, limit))
		if err != nil {
			writeDecodeError(w, err)
			return
		}
		result, err := s.word.convertMarkdown(r.Context(), data, export)
		if err != nil {
			s.writeFailure(w, r, err)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Type", contentType)
		_, _ = w.Write(result)
	}
}

func (s *wordService) convertMarkdown(ctx context.Context, input []byte, export bool) ([]byte, error) {
	if len(input) == 0 || len(input) > maxWordASTBytes || !utf8.Valid(input) {
		return nil, appError(http.StatusBadRequest, "Dữ liệu Markdown trống, không phải UTF-8 hoặc vượt 32 MB.")
	}
	ctx, untrack := s.track(ctx)
	defer untrack()
	if err := s.queue.acquire(ctx); err != nil {
		return nil, err
	}
	defer s.queue.release()
	defer s.runTimes.since(time.Now())
	from, to := markdownDialect, "json"
	if export {
		from, to = to, from
		var ast map[string]any
		if err := json.Unmarshal(input, &ast); err != nil {
			return nil, appError(http.StatusBadRequest, "Cấu trúc xuất Markdown không hợp lệ.")
		}
		if _, ok := ast["blocks"].([]any); !ok {
			return nil, appError(http.StatusBadRequest, "Thiếu nội dung xuất Markdown.")
		}
		if err := validateWordAST(ast, new(int), new(int)); err != nil {
			return nil, appError(http.StatusBadRequest, err.Error())
		}
		// Validate and pass the same parsed object, including for duplicate keys.
		input, _ = json.Marshal(ast)
	}
	exe, err := findPandoc()
	if err != nil {
		return nil, appError(http.StatusServiceUnavailable, pandocUnavailableMessage())
	}
	dir, err := os.MkdirTemp("", "vietlatex-markdown-")
	if err != nil {
		return nil, appError(http.StatusInternalServerError, "Không thể tạo thư mục Markdown tạm.")
	}
	defer func() { _ = removeWorkDirectory(dir) }()
	if err := os.WriteFile(filepath.Join(dir, "document"), input, 0600); err != nil {
		return nil, appError(http.StatusInternalServerError, "Không ghi được dữ liệu Markdown tạm.")
	}
	out, err := runCommandWithLimit(ctx, exe, []string{"--sandbox", "--wrap=none", "-f", from, "-t", to, "document"}, dir, maxTexCommandTime, maxWordASTBytes)
	if err != nil {
		return nil, pandocError(err)
	}
	if astTruncated(out) {
		return nil, appError(http.StatusRequestEntityTooLarge, "Nội dung Markdown sau chuyển đổi vượt 32 MB.")
	}
	if !export && !json.Valid(out) {
		return nil, appError(http.StatusUnprocessableEntity, "Không đọc được cấu trúc Markdown.")
	}
	return out, nil
}
