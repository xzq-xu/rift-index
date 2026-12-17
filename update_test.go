package main

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestUpdateVersions(t *testing.T) {
	for _, pair := range [][2]string{{"v0.10.0", "v0.9.8"}, {"v1.0.0", "v0.12.1"}, {"v0.3.10", "v0.3.9"}} {
		if !newer(pair[0], pair[1]) || newer(pair[1], pair[0]) {
			t.Fatal(pair)
		}
	}
	for _, v := range []string{"v0.3.0", "dev", "v0.3.0-rc.2", "v01.4.1", "v1.3.0/x", "v4", "1.0.0", "v9999999999999.0.0"} {
		if newer(v, "v0.3.0") || newer("v0.3.1", "dev") {
			t.Fatal(v)
		}
	}
	if len(githubSource().key) != ed25519.PublicKeySize {
		t.Fatal("invalid embedded public key")
	}
}

type updateTransport func(*http.Request) (*http.Response, error)

func (fn updateTransport) RoundTrip(r *http.Request) (*http.Response, error) { return fn(r) }
func updateReply(data []byte) *http.Response {
	return &http.Response{StatusCode: 200, ContentLength: int64(len(data)), Body: io.NopCloser(bytes.NewReader(data))}
}
func testArchive(t *testing.T, names ...string) []byte {
	t.Helper()
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	for _, name := range names {
		f, err := w.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = f.Write([]byte("not a PE")); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestUpdateSignedDownload(t *testing.T) {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	data := testArchive(t, winApp)
	real := os.Getenv("RIFT_TEST_BUNDLE")
	if real != "" {
		if data, err = os.ReadFile(real); err != nil {
			t.Fatal(err)
		}
	}
	digest := checksum(data)
	tag := "v0.4.0"
	sig := ed25519.Sign(priv, []byte("rift-index/windows-amd64/v1\n"+tag+"\n"+digest+"\n"))
	if !signedRelease(pub, tag, digest, sig) || signedRelease(pub, "v0.5.0", digest, sig) || signedRelease(pub, tag, checksum(nil), sig) {
		t.Fatal("version or file not bound to signature")
	}
	raw := []byte(fmt.Sprintf(`{"tag_name":%q,"assets":[{"name":%q,"size":%d,"digest":"sha256:%s","state":"uploaded","browser_download_url":"https://invalid.example/bad"},{"name":%q,"size":64,"state":"uploaded"}]}`, tag, winBundle, len(data), digest, winBundle+".sig"))
	s := githubSource()
	s.key = pub
	files := map[string][]byte{releaseAPI: raw, releaseFiles + tag + "/" + winBundle: data, releaseFiles + tag + "/" + winBundle + ".sig": sig}
	gets := 0
	s.client.Transport = updateTransport(func(r *http.Request) (*http.Response, error) {
		if r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" {
			t.Fatal("sent private headers")
		}
		b, ok := files[r.URL.String()]
		if !ok {
			t.Fatal(r.URL)
		}
		gets++
		return updateReply(b), nil
	})
	ctx := context.Background()
	rel, err := s.latest(ctx)
	if err != nil || rel.Tag != tag {
		t.Fatal(err)
	}
	download := func() ([]byte, error) { return s.download(ctx, rel, "v0.3.0", nil) }
	body, err := download()
	if real != "" {
		if err != nil {
			t.Fatal(err)
		}
		expected, e := os.ReadFile(filepath.Join(filepath.Dir(real), winApp))
		if e != nil || !bytes.Equal(body, expected) {
			t.Fatal("wrong extracted file")
		}
	} else if err == nil || !strings.Contains(err.Error(), "Windows x64") {
		t.Fatal("accepted malformed PE", err)
	}
	if gets != 3 {
		t.Fatalf("requests: %d", gets)
	}
	sig[3] ^= 1
	if _, e := download(); e == nil || !strings.Contains(e.Error(), "签名") || gets != 4 {
		t.Fatal("fetched ZIP with invalid signature", e)
	}
	sig[3] ^= 1
	data[len(data)/2] ^= 1
	if _, e := download(); e == nil || !strings.Contains(e.Error(), "校验") {
		t.Fatal("accepted corrupt package", e)
	}
	files[releaseFiles+tag+"/"+winBundle] = data[:len(data)/2]
	if _, e := download(); e == nil {
		t.Fatal("accepted partial download")
	}
	rel.Assets = rel.Assets[:1]
	if _, e := download(); e == nil {
		t.Fatal("accepted unsigned update")
	}
	for _, tag := range []string{"v0.2.0", "v0.3.0", "v0.4.0-beta.1"} {
		rel.Tag = tag
		if _, e := download(); e == nil {
			t.Fatal(tag)
		}
	}
	for _, names := range [][]string{{"../" + winApp}, {winApp, winApp}, {"README.txt"}, {winApp, "other.exe"}} {
		if _, err := unpackApp(testArchive(t, names...)); err == nil {
			t.Fatal(names)
		}
	}
	origin, _ := http.NewRequest("GET", releaseFiles+tag+"/"+winBundle, nil)
	for _, host := range []string{"http://release-assets.githubusercontent.com/a", "https://other.example/a", "https://release-assets.githubusercontent.com.evil.example/a"} {
		u, _ := url.Parse(host)
		if s.client.CheckRedirect(&http.Request{URL: u}, []*http.Request{origin}) == nil {
			t.Fatal(host)
		}
	}
}

func TestUpdateSettingsAndIdle(t *testing.T) {
	dir := t.TempDir()
	l, err := openLedger(dir)
	if err != nil {
		t.Fatal(err)
	}
	u := newUpdater(dir, winApp, "v0.3.0")
	l.updates = u
	var checks atomic.Int32
	u.source.client.Transport = updateTransport(func(r *http.Request) (*http.Response, error) {
		checks.Add(1)
		return updateReply([]byte(`{"tag_name":"v0.3.0"}`)), nil
	})
	action := func(body string, status int) {
		r := httptest.NewRequest("POST", home+"/api/update", strings.NewReader(body))
		r.Header.Set("X-Rift", "1")
		w := httptest.NewRecorder()
		l.serve(w, r)
		if w.Code != status {
			t.Fatal(w.Code, w.Body)
		}
	}
	action(`{"action":"check","url":"https://invalid.example"}`, 400)
	action(`{"action":"disable"}`, 200)
	if newUpdater(dir, winApp, "v0.3.0").state.Auto {
		t.Fatal("preference lost")
	}
	l.updateAction("timer")
	if u.status().Phase != "idle" || checks.Load() != 0 {
		t.Fatal("disabled auto-check")
	}
	action(`{"action":"check"}`, 200)
	until := time.Now().Add(2 * time.Second)
	for u.status().Phase == "checking" && time.Now().Before(until) {
		time.Sleep(5 * time.Millisecond)
	}
	if u.status().Phase != "current" || u.status().Auto || checks.Load() != 1 {
		t.Fatal(u.status())
	}
	r := httptest.NewRequest("GET", home+"/api/state?editing=1", nil)
	r.Header.Set("X-Rift", "1")
	w := httptest.NewRecorder()
	l.serve(w, r)
	var state struct{ Update *updateStatus }
	if json.Unmarshal(w.Body.Bytes(), &state) != nil || state.Update == nil || state.Update.Current != "v0.3.0" {
		t.Fatal(w.Body)
	}
	now := time.Now()
	if l.updateIdle(now) {
		t.Fatal("dialog must defer update")
	}
	now = now.Add(time.Minute)
	if !l.updateIdle(now) {
		t.Fatal("expected idle")
	}
	s := startSnapshot(t, 3)
	l.updateLive(&recording{}, &s, now, testQueue(false, 420))
	if l.updateIdle(now.Add(30 * time.Second)) {
		t.Fatal("game or post-game hold lost")
	}
	now = now.Add(time.Minute)
	for _, busy := range []*bool{&l.Busy, &l.scanning, &l.stopping} {
		*busy = true
		if l.updateIdle(now) {
			t.Fatal("unsafe restart")
		}
		*busy = false
	}
	l.Opening = &Opening{}
	if l.updateIdle(now) {
		t.Fatal("opening ignored")
	}
}

// Optional read-only acceptance test against the public release. Never
// starts anything downloaded by this test.
func TestUpdatePublished(t *testing.T) {
	tag := os.Getenv("RIFT_TEST_PUBLIC")
	if tag == "" {
		t.Skip("no public release requested")
	}
	ctx := context.Background()
	s := githubSource()
	rel, err := s.latest(ctx)
	if err != nil || tag != rel.Tag {
		t.Fatal("unexpected GitHub release", rel.Tag, err)
	}
	raw, err := s.download(ctx, rel, "v0.2.0", nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Log("verified", rel.Tag, checksum(raw))
}
