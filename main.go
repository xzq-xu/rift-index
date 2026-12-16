package main

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"time"
)

//go:embed dist/index.html
var index []byte

// The release build sets this to the tag used to build both clients.
var version = "dev"

const addr = "127.0.0.1:17857"
const home = "http://" + addr

func (l *Ledger) serve(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Cache-Control", "no-store")
	h.Set("X-Frame-Options", "DENY")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Cross-Origin-Resource-Policy", "same-origin")
	if r.Host != addr || (r.Header.Get("Origin") != "" && r.Header.Get("Origin") != home) {
		http.Error(w, "Forbidden", 403)
		return
	}
	if r.Method == "GET" && r.URL.Path == "/" {
		h.Set("Content-Type", "text/html; charset=utf-8")
		w.Write(index)
		return
	}
	if r.Header.Get("X-Rift") != "1" {
		http.Error(w, "Forbidden", 403)
		return
	}
	if r.Method == "GET" && r.URL.Path == "/api/share" {
		l.Lock()
		games := make([]Game, 0, len(l.games))
		for _, g := range l.games {
			if trackedMode(g.Mode) && !g.Pending {
				games = append(games, g)
			}
		}
		l.Unlock()
		offset := bytes.LastIndex(index, []byte("</body>"))
		if len(games) == 0 || offset < 0 {
			http.Error(w, "No data", 400)
			return
		}
		h.Set("Content-Type", "text/html; charset=utf-8")
		h.Set("Content-Disposition", "attachment; filename=RiftIndex.html")
		w.Write(index[:offset])
		fmt.Fprint(w, `<script id="rift-share" type="application/json">`)
		// Default JSON encoder escapes '<', '>' and '&', including in player names.
		json.NewEncoder(w).Encode(games)
		fmt.Fprint(w, "</script>")
		w.Write(index[offset:])
		return
	}
	h.Set("Content-Type", "application/json")
	if r.Method == "GET" && r.URL.Path == "/api/state" {
		l.Lock()
		defer l.Unlock()
		state := struct {
			Status
			Games *[]Game `json:"games,omitempty"`
		}{l.Status, nil}
		if r.URL.Query().Get("version") != fmt.Sprint(l.Version) {
			visible := make([]Game, 0, len(l.games))
			for _, g := range l.games {
				if trackedMode(g.Mode) {
					visible = append(visible, g)
				}
			}
			state.Games = &visible
		}
		json.NewEncoder(w).Encode(state)
		return
	}
	if r.Method != "POST" {
		http.NotFound(w, r)
		return
	}
	if r.URL.Path == "/api/backfill" {
		l.backfill(w, r)
		return
	}
	var body struct {
		ID     string
		Winner int
		Games  []Game
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 48<<20)).Decode(&body) != nil {
		http.Error(w, "Invalid data", 400)
		return
	}
	var err error
	count := 0
	switch r.URL.Path {
	case "/api/history":
		l.query(body.ID)
	case "/api/import":
		count, err = l.add(body.Games)
	case "/api/confirm", "/api/remove":
		err = l.modify(body.ID, body.Winner, r.URL.Path == "/api/remove")
	default:
		http.NotFound(w, r)
		return
	}
	if err != nil {
		http.Error(w, "Invalid data or write failed", 400)
		return
	}
	json.NewEncoder(w).Encode(map[string]int{"count": count})
}
func main() {
	dir, err := os.UserConfigDir()
	if err != nil {
		log.Fatal(err)
	}
	if local := os.Getenv("LOCALAPPDATA"); local != "" && runtime.GOOS == "windows" {
		dir = local
	}
	dir = filepath.Join(dir, "RiftIndex")
	l, err := openLedger(dir)
	if err != nil {
		log.Fatal("Cannot open local ledger: ", err)
	}
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		log.Fatal("Rift Index may already be running. Open ", home, " in your browser. ", err)
	}
	fmt.Printf("Rift Index %s   |   LOL Custom Games\n\nDashboard: %s\nLocal data: %s\nKeep this window open while playing. Ctrl+C to stop.\n", version, home, dir)
	if runtime.GOOS == "windows" {
		l.syncHistory()
		go l.monitor()
		_ = exec.Command("rundll32.exe", "url.dll,FileProtocolHandler", home).Start()
	}
	srv := &http.Server{Handler: http.HandlerFunc(l.serve), ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 60 * time.Second}
	log.Fatal(srv.Serve(ln))
}
