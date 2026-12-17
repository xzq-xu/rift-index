package main

import (
	"bytes"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

// Two separate test builds exercise the real process locks, sibling staging,
// pipe handshakes and rollback without connecting to a game or real ledger.
const fromTest = "v1.0.0"
const toTest = "v1.0.1"

func TestMain(m *testing.M) {
	if os.Getenv("RIFT_SWAP_CHILD") != "isolated" {
		os.Exit(m.Run())
	}
	if err := swapChild(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	os.Exit(0)
}

func swapChild() error {
	self, err := os.Executable()
	if err != nil {
		return err
	}
	dir := os.Getenv("RIFT_SWAP_DIR")
	version = fromTest
	if os.Args[1] == stageArg || os.Args[1] == startArg {
		version = toTest
	}
	switch os.Args[1] {
	case "install-test":
		image, err := os.ReadFile(filepath.Join(dir, "candidate"))
		if err != nil {
			return err
		}
		staged, err := stageUpdate(self, fromTest, toTest, image)
		if err != nil {
			return err
		}
		return staged.child.commit()
	case stageArg:
		return runStage(self, os.Args[2], os.Args[3], os.Args[4])
	case startArg, restoreArg:
		if os.Args[1] == startArg && os.Getenv("RIFT_SIMULATE_FAILURE") == "true" {
			return fmt.Errorf("simulated first launch failure")
		}
		if _, err = openLedger(dir); err != nil {
			return err
		}
		if err = awaitParent(); err != nil {
			return err
		}
		u := newUpdater(dir, self, version)
		u.afterRestart(os.Args[1] == restoreArg, os.Args[3])
		cleanStage(self, os.Args[2], os.Args[4])
		return os.WriteFile(filepath.Join(dir, "result"), []byte(version), 0600)
	}
	return fmt.Errorf("unexpected test invocation")
}

func TestUpdateSwap(t *testing.T) {
	if os.Getenv("RIFT_TEST_SWAP") != "1" {
		t.Skip("opt-in subprocess test")
	}
	tmp := t.TempDir()
	candidate := filepath.Join(tmp, "new.exe")
	build := exec.Command("go", "test", "-c", "-ldflags=-s -w -buildid=different-image", "-o", candidate, ".")
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("%s %v", out, err)
	}
	read := func(path string) []byte {
		b, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	newImage, oldImage := read(candidate), read(self)
	if bytes.Equal(oldImage, newImage) {
		t.Fatal("test builds must differ")
	}
	for _, fail := range []bool{false, true} {
		dir := filepath.Join(tmp, fmt.Sprintf("测试 & spaces %t", fail))
		if err := os.Mkdir(dir, 0700); err != nil {
			t.Fatal(err)
		}
		target := filepath.Join(dir, winApp)
		saved := []byte(`{"games":[],"excluded":{"do-not-import":true}}`)
		for name, b := range map[string][]byte{winApp: oldImage, "candidate": newImage, "games.json": saved} {
			if err := writeImage(filepath.Join(dir, name), b); err != nil {
				t.Fatal(err)
			}
		}
		cmd := exec.Command(target, "install-test")
		cmd.Env = append(os.Environ(), "RIFT_SWAP_CHILD=isolated", "RIFT_SWAP_DIR="+dir, fmt.Sprintf("RIFT_SIMULATE_FAILURE=%t", fail))
		cmd.Stderr = os.Stderr
		if err := cmd.Run(); err != nil {
			t.Fatal(err)
		}
		until := time.Now().Add(time.Minute)
		for {
			if info, e := os.Stat(filepath.Join(dir, "result")); e == nil && info.Size() > 0 {
				break
			}
			if time.Now().After(until) {
				t.Fatal("no startup acknowledgement")
			}
			time.Sleep(100 * time.Millisecond)
		}
		want, tag, skip := newImage, toTest, ""
		if fail {
			want, tag, skip = oldImage, fromTest, toTest
		}
		u := newUpdater(dir, target, tag)
		if string(read(filepath.Join(dir, "result"))) != tag || u.settings.Failed != skip || !bytes.Equal(read(target), want) || !bytes.Equal(saved, read(filepath.Join(dir, "games.json"))) {
			t.Fatalf("wrong restart or changed ledger (rollback %v)", fail)
		}
		if slots, _ := filepath.Glob(filepath.Join(dir, ".rift-stage-*")); len(slots) > 0 {
			t.Fatal("leftover stage", slots)
		}
		t.Log("restarted", tag, "rollback", fail)
	}
}
