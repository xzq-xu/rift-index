package main

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"debug/pe"
	_ "embed"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const (
	releaseAPI   = "https://api.github.com/repos/xzq-xu/rift-index/releases/latest"
	releaseFiles = "https://github.com/xzq-xu/rift-index/releases/download/"
	winBundle    = "RiftIndex-Windows-x64.zip"
	winApp       = "RiftIndex.exe"
	maxBundle    = 64 << 20
	maxApp       = 96 << 20
)

//go:embed update.pub
var releasePublicKey string
var stableTag = regexp.MustCompile(`^v(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$`)

func newer(tag, installed string) bool {
	a, b := stableTag.FindStringSubmatch(tag), stableTag.FindStringSubmatch(installed)
	if a == nil || b == nil {
		return false
	}
	for i := 1; i <= 3; i++ {
		x, _ := strconv.Atoi(a[i])
		y, _ := strconv.Atoi(b[i])
		if x != y {
			return x > y
		}
	}
	return false
}

type ghRelease struct {
	Tag        string `json:"tag_name"`
	Draft      bool
	Prerelease bool
	Assets     []struct {
		Name, State, Digest string
		Size                int64
	}
}

type updateSource struct {
	client *http.Client
	key    ed25519.PublicKey
}

func githubSource() updateSource {
	key, _ := base64.StdEncoding.DecodeString(strings.TrimSpace(releasePublicKey))
	return updateSource{&http.Client{
		Timeout: 3 * time.Minute,
		CheckRedirect: func(r *http.Request, via []*http.Request) error {
			// Fixed repo and fixed filenames. Only follow asset redirects to GitHub's CDN.
			if len(via) > 3 || via[0].URL.Host != "github.com" || r.URL.Scheme != "https" || r.URL.User != nil ||
				(r.URL.Host != "release-assets.githubusercontent.com" && r.URL.Host != "objects.githubusercontent.com" && r.URL.Host != "github-releases.githubusercontent.com") {
				return http.ErrUseLastResponse
			}
			return nil
		},
	}, key}
}

func (s updateSource) get(ctx context.Context, url string, limit int64, report func(int)) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "RiftIndex/"+version)
	if url == releaseAPI {
		req.Header.Set("Accept", "application/vnd.github+json")
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, errors.New("无法连接 GitHub，请检查网络后重试")
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("GitHub 暂时无法提供更新（%d）", resp.StatusCode)
	}
	if resp.ContentLength > limit {
		return nil, errors.New("更新文件过大，已停止下载")
	}
	var buf bytes.Buffer
	r := io.LimitReader(resp.Body, limit+1)
	block := make([]byte, 64<<10)
	for {
		n, e := r.Read(block)
		buf.Write(block[:n])
		if int64(buf.Len()) > limit {
			return nil, errors.New("更新文件大小异常")
		}
		if report != nil && n > 0 {
			report(int(int64(buf.Len()) * 100 / limit))
		}
		if e == io.EOF {
			break
		}
		if e != nil {
			return nil, errors.New("更新下载中断，请稍后重试")
		}
	}
	return buf.Bytes(), nil
}

func (s updateSource) latest(ctx context.Context) (ghRelease, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	raw, err := s.get(ctx, releaseAPI, 1<<20, nil)
	if err != nil {
		return ghRelease{}, err
	}
	var rel ghRelease
	if json.Unmarshal(raw, &rel) != nil || rel.Prerelease || rel.Draft || !stableTag.MatchString(rel.Tag) {
		return ghRelease{}, errors.New("暂时没有可用的正式版信息")
	}
	return rel, nil
}

func checksum(data []byte) string { return fmt.Sprintf("%x", sha256.Sum256(data)) }

// The release workflow signs the version AND the ZIP digest. A valid old
// package cannot be replayed under a newer tag or swapped between targets.
func signedRelease(key ed25519.PublicKey, tag, digest string, sig []byte) bool {
	sum, err := hex.DecodeString(digest)
	msg := "rift-index/windows-amd64/v1\n" + tag + "\n" + digest + "\n"
	return err == nil && len(sum) == sha256.Size && len(key) == ed25519.PublicKeySize && stableTag.MatchString(tag) && ed25519.Verify(key, []byte(msg), sig)
}

func (s updateSource) download(ctx context.Context, rel ghRelease, installed string, progress func(int)) ([]byte, error) {
	if rel.Draft || rel.Prerelease || !newer(rel.Tag, installed) {
		return nil, errors.New("只允许安装更新的正式版")
	}
	var size int64
	var digest string
	var bundles, signatures int
	for _, a := range rel.Assets {
		if a.State != "uploaded" {
			continue
		}
		switch a.Name {
		case winBundle:
			bundles++
			size = a.Size
			if strings.HasPrefix(a.Digest, "sha256:") {
				digest = strings.TrimPrefix(a.Digest, "sha256:")
			}
		case winBundle + ".sig":
			if a.Size == ed25519.SignatureSize {
				signatures++
			}
		}
	}
	if bundles != 1 || signatures != 1 || size <= 0 || size > maxBundle || digest == "" {
		return nil, errors.New("发布包或签名不完整，保留当前版本")
	}
	url := releaseFiles + rel.Tag + "/" + winBundle
	sig, err := s.get(ctx, url+".sig", ed25519.SignatureSize, nil)
	if err != nil {
		return nil, err
	}
	if !signedRelease(s.key, rel.Tag, digest, sig) {
		return nil, errors.New("发布签名验证失败，已拒绝安装")
	}
	data, err := s.get(ctx, url, size, progress)
	if err != nil {
		return nil, err
	}
	if int64(len(data)) != size || checksum(data) != digest {
		return nil, errors.New("更新包校验失败，已拒绝安装")
	}
	return unpackApp(data)
}

func unpackApp(data []byte) ([]byte, error) {
	invalid := errors.New("不是有效的 Windows x64 助手更新包")
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil || len(z.File) > 2 {
		return nil, invalid
	}
	var app *zip.File
	for _, f := range z.File {
		// No archive path is ever passed to the filesystem.
		if !f.Mode().IsRegular() {
			return nil, invalid
		}
		if f.Name == "README.txt" {
			continue
		}
		if f.Name != winApp || app != nil || f.UncompressedSize64 > maxApp {
			return nil, invalid
		}
		app = f
	}
	if app == nil {
		return nil, invalid
	}
	r, err := app.Open()
	if err != nil {
		return nil, invalid
	}
	defer r.Close()
	raw, err := io.ReadAll(io.LimitReader(r, maxApp+1))
	if err != nil || len(raw) > maxApp {
		return nil, invalid
	}
	exe, err := pe.NewFile(bytes.NewReader(raw))
	if err != nil {
		return nil, invalid
	}
	defer exe.Close()
	if exe.Machine != pe.IMAGE_FILE_MACHINE_AMD64 || exe.Characteristics&pe.IMAGE_FILE_DLL != 0 || exe.Characteristics&pe.IMAGE_FILE_EXECUTABLE_IMAGE == 0 {
		return nil, invalid
	}
	return raw, nil
}
