package service

import (
	"os"
	"os/exec"
	"sync/atomic"
	"testing"
	"time"
)

// Once a warm process has been reaped its PID may belong to another process,
// so discard must not signal it again.
func TestWarmDiscardAfterExitDoesNotKill(t *testing.T) {
	command := exec.Command(os.Args[0], "-test.run=^$")
	if err := command.Start(); err != nil {
		t.Fatal(err)
	}
	var kills atomic.Int32
	warm := &warmTeX{cmd: command, stdout: &limitedBuffer{}, stderr: &limitedBuffer{}, started: time.Now(), exited: make(chan struct{}), kill: func() { kills.Add(1) }}
	go warm.reap()
	select {
	case <-warm.exited:
	case <-time.After(30 * time.Second):
		t.Fatal("process did not exit")
	}
	warm.discard()
	if got := kills.Load(); got != 0 {
		t.Fatalf("discard after exit sent %d kill(s); want 0", got)
	}
}
