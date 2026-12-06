//go:build windows

package main

import (
	"errors"
	"log"
	"os"
	"syscall"
)

// watchParent holds a handle to the parent from startup, so a later reuse of
// its PID cannot be mistaken for the parent still running.
func watchParent(pid int) <-chan struct{} {
	process, err := os.FindProcess(pid)
	if errors.Is(err, syscall.Errno(87)) { // ERROR_INVALID_PARAMETER
		// OpenProcess reports a PID with no process this way: the parent is
		// already gone, as ESRCH reports on Unix.
		exited := make(chan struct{})
		close(exited)
		return exited
	}
	if err != nil {
		log.Printf("cannot watch parent process %d: %v", pid, err)
		return nil
	}
	exited := make(chan struct{})
	go func() {
		// Wait works for any process handle on Windows, not only children.
		_, _ = process.Wait()
		close(exited)
	}()
	return exited
}
