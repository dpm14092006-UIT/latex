package service

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"time"
)

// Oracle answers one question about the real Go functions, so the Rust
// versions can be compared with them. It is only compiled through -overlay.
func Oracle(function string, input []byte) any {
	switch function {
	case "compile-request":
		var request compileRequest
		if err := decodeSingleJSON(bytes.NewReader(input), &request); err != nil {
			return nil
		}
		return []any{hexed(request.Latex), oracleFiles(request.Images), oracleFiles(request.Assets), request.Fresh}
	case "limited-request":
		var request compileRequest
		body := http.MaxBytesReader(httptest.NewRecorder(), readCloser{bytes.NewReader(input)}, 64)
		recorder := httptest.NewRecorder()
		if err := decodeSingleJSON(body, &request); err != nil {
			writeDecodeError(recorder, err)
			return recorder.Code
		}
		return http.StatusOK
	case "origin":
		return allowedOrigin(string(input))
	case "error-body":
		recorder := httptest.NewRecorder()
		writeServiceError(recorder, &serviceError{status: 422, message: string(input), log: string(input), line: 7})
		return base64.StdEncoding.EncodeToString(recorder.Body.Bytes())
	case "durations":
		var samples []int64
		if err := json.Unmarshal(input, &samples); err != nil {
			panic(err)
		}
		stats := newDurationStats()
		for _, sample := range samples {
			stats.add(time.Duration(sample))
		}
		return stats.snapshot()
	case "queue":
		var steps [][2]int
		if err := json.Unmarshal(input, &steps); err != nil {
			panic(err)
		}
		return oracleQueue(steps)
	case "command":
		return oracleCommand(input)
	case "candidates":
		defer oracleEnvironment(input)()
		return [][]string{append([]string{}, platformXeLatexCandidates()...), append([]string{}, platformPandocCandidates()...)}
	case "look-up":
		defer oracleEnvironment(input)()
		path, err := exec.LookPath(os.Getenv("ORACLE_NAME"))
		if err != nil {
			return nil
		}
		return path
	}
	panic("unknown function " + function)
}

type readCloser struct{ *bytes.Reader }

func (readCloser) Close() error { return nil }

func hexed(value string) string { return base64.StdEncoding.EncodeToString([]byte(value)) }

func oracleFiles(files []encodedAsset) [][2]string {
	result := [][2]string{}
	for _, file := range files {
		result = append(result, [2]string{hexed(file.Filename), hexed(file.Data)})
	}
	return result
}

// oracleEnvironment sets variables from a JSON object and returns what puts
// the old ones back.
func oracleEnvironment(input []byte) func() {
	var values map[string]string
	if err := json.Unmarshal(input, &values); err != nil {
		panic(err)
	}
	old := map[string]string{}
	for name, value := range values {
		old[name] = os.Getenv(name)
		_ = os.Setenv(name, value)
	}
	return func() {
		for name, value := range old {
			_ = os.Setenv(name, value)
		}
	}
}

func oracleCommand(input []byte) any {
	var question struct {
		Executable string
		Arguments  []string
		Directory  string
		Timeout    int
		Cancel     int
		Limit      int
	}
	if err := json.Unmarshal(input, &question); err != nil {
		panic(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if question.Cancel > 0 {
		time.AfterFunc(time.Duration(question.Cancel)*time.Millisecond, cancel)
	}
	output, err := runCommandWithLimit(ctx, question.Executable, question.Arguments, question.Directory, time.Duration(question.Timeout)*time.Millisecond, question.Limit)
	if err == nil {
		return []string{"done", base64.StdEncoding.EncodeToString(output)}
	}
	if errors.Is(err, errClientCancelled) {
		return []string{"cancelled"}
	}
	var failure *commandError
	if !errors.As(err, &failure) {
		panic(err)
	}
	var exit *exec.ExitError
	switch {
	case failure.missing:
		return []string{"missing", failure.Error()}
	case failure.timeout:
		return []string{"timeout", hexed(failure.output), failure.Error()}
	case errors.As(failure.cause, &exit):
		return []string{"failed", hexed(failure.output), failure.Error()}
	}
	// Go and Rust word the errors of the system differently.
	return []string{"error", hexed(failure.output)}
}

// oracleQueue replays steps one at a time and reports the queue after each.
// Step 0 starts with the limit and queue length.
func oracleQueue(steps [][2]int) []string {
	queue := newCompileQueue(steps[0][0], steps[0][1])
	type request struct {
		cancel context.CancelFunc
		done   chan error
		state  string
	}
	var requests []*request
	settle := func() {
		stats := queue.stats()
		granted, waiting := 0, 0
		// Every request that no longer waits in the queue must have answered.
		for deadline := time.Now().Add(5 * time.Second); ; time.Sleep(20 * time.Microsecond) {
			granted, waiting = 0, 0
			for _, item := range requests {
				if item.state == "waiting" {
					select {
					case err := <-item.done:
						switch {
						case err == nil:
							item.state = "running"
						case errors.Is(err, errClientCancelled):
							item.state = "cancelled"
						default:
							item.state = "refused"
						}
					default:
						waiting++
					}
				}
				if item.state == "running" {
					granted++
				}
			}
			stats = queue.stats()
			if waiting == stats["queued"] && granted == stats["active"] {
				return
			}
			if time.Now().After(deadline) {
				panic("queue did not settle")
			}
		}
	}
	var report []string
	for _, step := range steps[1:] {
		value := step[1]
		switch step[0] {
		case 0:
			ctx, cancel := context.WithCancel(context.Background())
			item := &request{cancel: cancel, done: make(chan error, 1), state: "waiting"}
			requests = append(requests, item)
			before := queue.stats()
			go func() { item.done <- queue.acquire(ctx) }()
			for {
				now := queue.stats()
				if now["queued"] != before["queued"] || now["active"] != before["active"] || len(item.done) > 0 {
					break
				}
				time.Sleep(10 * time.Microsecond)
			}
		case 1:
			if value < len(requests) && requests[value].state == "running" {
				requests[value].state = "finished"
				queue.release()
			}
		case 2:
			if value < len(requests) && requests[value].state == "waiting" {
				requests[value].cancel()
				<-func() chan struct{} {
					settled := make(chan struct{})
					go func() {
						err := <-requests[value].done
						if !errors.Is(err, errClientCancelled) {
							panic(err)
						}
						requests[value].state = "cancelled"
						close(settled)
					}()
					return settled
				}()
			}
		case 3:
			queue.setLimit(value)
		case 4:
			queue.admit()
		case 5:
			if queue.stats()["admitted"] > 0 {
				queue.leave()
			}
		case 6:
			queue.close()
		}
		settle()
		stats := queue.stats()
		line := fmt.Sprint(stats["active"], stats["queued"], stats["concurrency"], stats["admitted"], stats["completed"], stats["rejectedQueue"], stats["rejectedAdmission"])
		for _, item := range requests {
			line += " " + item.state
		}
		report = append(report, line)
	}
	return report
}
