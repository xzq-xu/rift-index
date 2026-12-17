package main

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// Windows locks a running executable. Start the verified new build in a
// private sibling directory first. It prepares both files before the old
// server exits, then replaces the original path and supervises first boot.
var stageName = regexp.MustCompile(`^\.rift-stage-[0-9]+$`)

const (
	stageArg   = "--rift-stage"
	startArg   = "--rift-updated"
	restoreArg = "--rift-restored"
)

type childProcess struct {
	process *os.Process
	gate    *os.File
}

func (c *childProcess) stop() {
	c.gate.Close()
	_ = c.process.Kill()
	_, _ = c.process.Wait()
}
func (c *childProcess) commit() error {
	_, err := c.gate.Write([]byte{1})
	if err != nil {
		c.stop()
		return err
	}
	c.gate.Close()
	return c.process.Release()
}

// A private pipe handshake verifies both version and readiness. No command
// shell, remotely supplied paths or local HTTP "run executable" endpoint.
func startChild(exe, expected string, args ...string) (*childProcess, error) {
	in, gate, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	defer in.Close()
	ready, out, err := os.Pipe()
	if err != nil {
		gate.Close()
		return nil, err
	}
	defer ready.Close()
	cmd := exec.Command(exe, args...)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = in, out, os.Stderr
	err = cmd.Start()
	out.Close()
	if err != nil {
		gate.Close()
		return nil, err
	}
	c := &childProcess{cmd.Process, gate}
	result := make(chan string, 1)
	go func() {
		line, _ := bufio.NewReader(io.LimitReader(ready, 128)).ReadString('\n')
		result <- line
	}()
	select {
	case line := <-result:
		if line == "READY "+expected+"\n" {
			return c, nil
		}
	case <-time.After(25 * time.Second):
	}
	c.stop()
	return nil, errors.New("new process did not report the expected version")
}

func awaitParent() error {
	if _, err := fmt.Fprintln(os.Stdout, "READY "+version); err != nil {
		return err
	}
	os.Stdout = os.Stderr
	var b [1]byte
	if _, err := io.ReadFull(os.Stdin, b[:]); err != nil || b[0] != 1 {
		return errors.New("update cancelled")
	}
	return nil
}

func writeImage(path string, b []byte) error {
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0700)
	if err != nil {
		return err
	}
	if _, err = f.Write(b); err == nil {
		err = f.Sync()
	}
	ce := f.Close()
	if err != nil {
		return err
	}
	return ce
}

func checkedImage(path, sum string) ([]byte, error) {
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxApp {
		return nil, errors.New("invalid application file")
	}
	b, err := os.ReadFile(path)
	if err != nil || checksum(b) != sum {
		return nil, errors.New("application file changed during update")
	}
	return b, nil
}

type stagedUpdate struct {
	child *childProcess
	dir   string
}

func (s *stagedUpdate) cancel() {
	s.child.stop()
	os.RemoveAll(s.dir)
}

func stageUpdate(target, oldTag, newTag string, raw []byte) (*stagedUpdate, error) {
	if !strings.EqualFold(filepath.Base(target), winApp) || !newer(newTag, oldTag) {
		return nil, errors.New("请使用原文件名 RiftIndex.exe 运行正式版")
	}
	old, err := os.ReadFile(target)
	if err != nil {
		return nil, err
	}
	dir, err := os.MkdirTemp(filepath.Dir(target), ".rift-stage-")
	if err != nil {
		return nil, err
	}
	helper := filepath.Join(dir, winApp)
	if err = writeImage(helper, raw); err == nil {
		sum := checksum(raw)
		if _, err = checkedImage(helper, sum); err == nil {
			var child *childProcess
			child, err = startChild(helper, newTag, stageArg, oldTag, checksum(old), sum)
			if err == nil {
				return &stagedUpdate{child, dir}, nil
			}
		}
	}
	os.RemoveAll(dir)
	return nil, err
}

// MoveFileEx can briefly fail while Windows releases a process image.
// There is never a gap where the installed executable has been deleted.
func replaceImage(src, dst string) error {
	deadline := time.Now().Add(12 * time.Second)
	for {
		err := os.Rename(src, dst)
		if err == nil || time.Now().After(deadline) {
			return err
		}
		time.Sleep(200 * time.Millisecond)
	}
}

func runStage(self, oldTag, oldSum, newSum string) error {
	dir := filepath.Dir(self)
	slot := filepath.Base(dir)
	if !stageName.MatchString(slot) || filepath.Base(self) != winApp || !newer(version, oldTag) {
		return errors.New("invalid update stage")
	}
	target := filepath.Join(filepath.Dir(dir), winApp)
	old, err := checkedImage(target, oldSum)
	if err != nil {
		return err
	}
	next, err := checkedImage(self, newSum)
	if err != nil {
		return err
	}
	previous, fresh := filepath.Join(dir, "previous"), filepath.Join(dir, "next")
	if err = writeImage(previous, old); err != nil {
		return err
	}
	if err = writeImage(fresh, next); err != nil {
		return err
	}
	if _, err = checkedImage(previous, oldSum); err != nil {
		return err
	}
	if _, err = checkedImage(fresh, newSum); err != nil {
		return err
	}
	if err = awaitParent(); err != nil {
		return err
	}
	// On Windows the restarted app removes the stage after this process exits.
	// On Unix it can remove our image first, so also retire an empty slot here.
	defer os.Remove(dir)
	if _, err = checkedImage(target, oldSum); err != nil {
		return err
	}
	launch := func(tag, flag, sum string) error {
		if _, e := checkedImage(target, sum); e != nil {
			return e
		}
		child, e := startChild(target, tag, flag, slot, version, newSum)
		if e != nil {
			return e
		}
		return child.commit()
	}
	err = replaceImage(fresh, target)
	if err == nil {
		if err = launch(version, startArg, newSum); err == nil {
			os.Remove(previous)
			return nil
		}
		fmt.Fprintln(os.Stderr, "New version failed to start. Restoring previous version.")
		if _, err = checkedImage(previous, oldSum); err != nil {
			return err
		}
		if err = replaceImage(previous, target); err != nil {
			return fmt.Errorf("restore %s manually: %w", previous, err)
		}
	}
	// The previous version suppresses this release until an explicit retry.
	if err = launch(oldTag, restoreArg, oldSum); err != nil {
		return err
	}
	os.Remove(fresh)
	os.Remove(previous)
	return nil
}

func cleanStage(target, slot, sum string) {
	if !stageName.MatchString(slot) {
		return
	}
	dir := filepath.Join(filepath.Dir(target), slot)
	info, err := os.Lstat(dir)
	if err != nil || !info.IsDir() {
		return
	}
	file := filepath.Join(dir, winApp)
	if _, err := checkedImage(file, sum); err != nil {
		return
	}
	for i := 0; i < 30; i++ {
		if os.Remove(file) == nil {
			os.Remove(dir)
			return
		}
		time.Sleep(300 * time.Millisecond)
	}
}
