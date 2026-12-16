// Package the embedded dashboard and Windows helper from the repository root.
package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
)

const (
	exe     = "RiftIndex.exe"
	bundle  = "RiftIndex-Windows-x64.zip"
	offline = "RiftIndex-Offline.html"
)

func check(err error) {
	if err != nil {
		log.Fatal(err)
	}
}

func read(path string) []byte {
	b, err := os.ReadFile(path)
	check(err)
	return b
}

func write(name string, data []byte) {
	check(os.WriteFile(filepath.Join("release", name), data, 0644))
}

func main() {
	version := os.Getenv("VITE_RIFT_VERSION")
	if version == "" {
		version = "dev"
	} else if !regexp.MustCompile("^v[0-9]+[.][0-9]+[.][0-9]+(-[a-zA-Z0-9.-]+)?$").MatchString(version) {
		log.Fatal("Invalid release version")
	}
	check(os.MkdirAll("release", 0755))
	path := filepath.Join("release", exe)
	build := exec.Command("go", "build", "-trimpath", "-buildvcs=false", "-ldflags", "-s -w -X main.version="+version, "-o", path, ".")
	build.Env = append(os.Environ(), "GOOS=windows", "GOARCH=amd64", "CGO_ENABLED=0")
	build.Stdout, build.Stderr = os.Stdout, os.Stderr
	check(build.Run())

	guide := string(read("README.md"))
	_, guide, found := strings.Cut(guide, "## 在 Windows 上使用")
	if !found {
		log.Fatal("Missing Windows guide")
	}
	guide, _, _ = strings.Cut(guide, "## 开发和验证")
	guide = strings.ReplaceAll(guide, "\r\n", "\n")
	guide = strings.NewReplacer("\x60", "", "## ", "").Replace(guide)
	guide = regexp.MustCompile("\\[([^]]+)\\]\\(([^)]+)\\)").ReplaceAllString(guide, "$1 ($2)")
	guide = "\uFEFF峡谷身价 · Rift Index " + version + "\n\n在 Windows 上使用" + guide
	write("README.txt", []byte(strings.ReplaceAll(guide, "\n", "\r\n")))

	// Only distribute the program and guide, never the local data directory.
	var buf bytes.Buffer
	z := zip.NewWriter(&buf)
	for _, name := range []string{exe, "README.txt"} {
		w, err := z.Create(name)
		check(err)
		_, err = w.Write(read(filepath.Join("release", name)))
		check(err)
	}
	check(z.Close())
	write(bundle, buf.Bytes())
	write(offline, read("dist/index.html"))
	var hashes strings.Builder
	for _, name := range []string{bundle, offline} {
		fmt.Fprintf(&hashes, "%x  %s\n", sha256.Sum256(read(filepath.Join("release", name))), name)
	}
	write("SHA256SUMS.txt", []byte(hashes.String()))
	fmt.Print(hashes.String())
}
