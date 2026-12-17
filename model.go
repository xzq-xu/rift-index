package main

import (
	"encoding/json"
	"errors"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"
)

type Player struct {
	Name    string         `json:"name"`
	Hero    string         `json:"hero"`
	K       int            `json:"k"`
	D       int            `json:"d"`
	A       int            `json:"a"`
	Metrics map[string]int `json:"metrics,omitempty"`
}

// Only these individual post-game statistics belong in the saved ledger.
var metricNames = []string{"damage", "mitigation", "control", "objectives", "vision", "healing", "shielding"}

func (g Game) hasMetrics() bool {
	for _, p := range g.Players {
		if len(p.Metrics) > 0 {
			return true
		}
	}
	return false
}

// Players and every frame list blue players first, then red players.
type Frame [][3]int

func trackedMode(m string) bool     { return m == "rift" || m == "hex" }
func balanced(total, blue int) bool { return blue > 0 && total == 2*blue }

type Game struct {
	ID       string   `json:"id"`
	Time     int64    `json:"time"`
	Duration int      `json:"duration"`
	Mode     string   `json:"mode"`
	Winner   int      `json:"winner"`
	BlueSize int      `json:"blueSize,omitempty"`
	Players  []Player `json:"players"`
	Frames   []Frame  `json:"frames,omitempty"`
	Source   string   `json:"source"`
	Pending  bool     `json:"pending,omitempty"`
}

func (g Game) historical() bool { return g.Source == "lcu" || g.Source == "sgp" }
func (g Game) valid() bool      { return trackedMode(g.Mode) && g.validRecord() }

// Keep existing ARAM records on disk, but never include them in the active ledger.
func (g Game) validRecord() bool {
	blue := g.BlueSize
	// Previously saved 5v5 games did not store a team boundary.
	if blue == 0 && len(g.Players) == 10 {
		blue = 5
	}
	if !balanced(len(g.Players), blue) {
		return false
	}

	if g.Source != "live" && !g.historical() && g.Source != "import" {
		return false
	}
	if g.ID == "" || len(g.ID) > 120 || g.Time < 1000000000000 || g.Time > 4102444800000 || g.Duration < 1 || g.Duration > 86400 || g.Winner < 0 || g.Winner > 2 || (!g.Pending && g.Winner == 0) || len(g.Frames) > 500 || (g.Mode != "rift" && g.Mode != "hex" && g.Mode != "aram") {
		return false
	}
	names := map[string]bool{}
	for _, p := range g.Players {
		if strings.TrimSpace(p.Name) == "" || names[p.Name] || len(p.Name) > 128 || len(p.Hero) > 100 || p.K < 0 || p.D < 0 || p.A < 0 || p.K > 999 || p.D > 999 || p.A > 999 {
			return false
		}
		names[p.Name] = true
		for key, value := range p.Metrics {
			if !slices.Contains(metricNames, key) || value < 0 || value > 100000000 {
				return false
			}
		}
	}
	for _, frame := range g.Frames {
		if len(frame) != len(g.Players) {
			return false
		}
		for _, row := range frame {
			for _, n := range row {
				if n < 0 || n > 999 {
					return false
				}
			}
		}
	}
	return true
}
func sameID(a, b Game) bool {
	if a.ID == b.ID {
		return true
	}
	if a.historical() {
		a, b = b, a
	}
	return strings.HasPrefix(a.ID, "live-game-") && b.historical() && strings.HasSuffix(b.ID, "-"+strings.TrimPrefix(a.ID, "live-game-")) && a.Time-b.Time < 1800000 && b.Time-a.Time < 1800000
}
func align(a, b Game) []int {
	if !sameID(a, b) && (a.Time-b.Time > 180000 || b.Time-a.Time > 180000) {
		return nil
	}
	// Player order may change in history. Reindex sampled frames by team and identity.
	if len(a.Players) != len(b.Players) || len(a.Players) < 2 {
		return nil
	}
	n := len(a.Players) / 2
	order := make([]int, len(a.Players))
	used := make([]bool, len(a.Players))
	for i, p := range a.Players {
		j := -1
		for k, q := range b.Players {
			if i/n != k/n || used[k] {
				continue
			}
			if p.Name == q.Name {
				j = k
				break
			}
			if strings.Split(p.Name, "#")[0] == strings.Split(q.Name, "#")[0] && p.Hero == q.Hero {
				j = k
			}
		}
		if j < 0 {
			return nil
		}
		used[j] = true
		order[i] = j
	}
	return order
}

// Fill missing fields from a newer export or a second history provider.
// Never rewrite KDA, player order, or sampled frames for an existing result.
func enrich(old, next Game) (Game, bool) {
	if old.ID != next.ID || old.Mode != next.Mode || old.Winner != next.Winner || old.Pending || next.Pending || !next.hasMetrics() {
		return old, false
	}
	order := align(old, next)
	if order == nil {
		return old, false
	}
	players := slices.Clone(old.Players)
	changed := false
	for i, j := range order {
		a, b := old.Players[i], next.Players[j]
		if a.Hero != b.Hero || a.K != b.K || a.D != b.D || a.A != b.A {
			return old, false
		}
		var updated map[string]int
		for key, v := range b.Metrics {
			if _, ok := a.Metrics[key]; ok {
				continue
			}
			if updated == nil {
				updated = map[string]int{}
				maps.Copy(updated, a.Metrics)
			}
			updated[key] = v
		}
		if updated != nil {
			players[i].Metrics = updated
			changed = true
		}
	}
	if changed {
		old.Players = players
	}
	return old, changed
}

func merge(games []Game, g Game) ([]Game, bool) {
	for i, old := range games {
		same := sameID(old, g)
		// Back-to-back short matches can have the same roster and start
		// within three minutes. Only infer a match for a live recording
		// without a game ID and a corresponding history entry.
		if !same {
			live, history := old, g
			if g.Source == "live" {
				live, history = g, old
			}
			if live.Source != "live" || !history.historical() || live.Mode != history.Mode || strings.HasPrefix(live.ID, "live-game-") {
				continue
			}
		}
		order := align(g, old)
		if !same && order == nil {
			continue
		}
		// Prefer confirmed results and authoritative history, but preserve
		// a better sampling series even if the history arrived first.
		preferNew := old.Pending && !g.Pending || old.Pending == g.Pending && !old.historical() && g.historical()
		if !preferNew {
			enriched, changed := enrich(old, g)
			if order == nil || len(g.Frames) <= len(old.Frames) {
				if changed {
					games[i] = enriched
				}
				return games, changed
			}
			g, old = enriched, g
			order = align(g, old)
		} else {
			g, _ = enrich(g, old)
		}
		if order != nil && len(old.Frames) > len(g.Frames) {
			g.Frames = make([]Frame, len(old.Frames))
			for j, f := range old.Frames {
				g.Frames[j] = make(Frame, len(order))
				for k, x := range order {
					g.Frames[j][k] = f[x]
				}
			}
		}
		games[i] = g
		return games, true
	}
	return append(games, g), true
}

type Status struct {
	Version int64    `json:"version"`
	Opening *Opening `json:"opening,omitempty"`
	Live    string   `json:"live"`
	History string   `json:"history"`
	Busy    bool     `json:"busy"`
	Account string   `json:"account"`
	Error   string   `json:"error"`
}
type Ledger struct {
	sync.Mutex
	Status
	path        string
	games       []Game
	excluded    map[string]bool
	scanning    bool
	updates     *updater
	updateAfter time.Time
	stopping    bool
}

func (l *Ledger) holdUpdates(until time.Time) {
	l.Lock()
	defer l.Unlock()
	if l.updateAfter.Before(until) {
		l.updateAfter = until
	}
}

type fileData struct {
	Games    []Game          `json:"games"`
	Excluded map[string]bool `json:"excluded,omitempty"`
}

func openLedger(dir string) (*Ledger, error) {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	l := &Ledger{excluded: map[string]bool{}, path: filepath.Join(dir, "games.json"), games: []Game{}, Status: Status{Version: time.Now().UnixMilli(), Live: "等待对局", History: "等待连接英雄联盟客户端"}}
	b, err := os.ReadFile(l.path)
	if os.IsNotExist(err) {
		return l, nil
	}
	if err != nil {
		return nil, err
	}
	var saved fileData
	if err = json.Unmarshal(b, &saved); err != nil || saved.Games == nil {
		if err = json.Unmarshal(b, &saved.Games); err != nil || saved.Games == nil {
			return nil, errors.New("invalid local ledger")
		}
	}
	l.games = saved.Games
	if saved.Excluded != nil {
		l.excluded = saved.Excluded
	}
	for _, g := range l.games {
		if !g.validRecord() {
			return nil, errors.New("invalid saved game")
		}
	}
	return l, nil
}
func (l *Ledger) commit(games []Game) error {
	sort.SliceStable(games, func(i, j int) bool { return games[i].Time < games[j].Time })
	raw, err := json.Marshal(fileData{games, l.excluded})
	if err == nil {
		err = os.WriteFile(l.path+".tmp", raw, 0600)
	}
	if err == nil {
		err = os.Rename(l.path+".tmp", l.path)
	}
	if err != nil {
		l.Error = "保存失败，请检查数据目录权限或磁盘空间"
		return err
	}
	l.Error = ""
	l.Version++
	l.games = games
	return nil
}
func (l *Ledger) add(list []Game) (int, error) {
	l.Lock()
	defer l.Unlock()
	next := append([]Game{}, l.games...)
	n := 0
	for _, g := range list {
		if !g.valid() {
			return 0, errors.New("invalid game")
		}
		var changed bool
		next, changed = merge(next, g)
		if changed {
			n++
		}
	}
	if n == 0 {
		return 0, nil
	}
	return n, l.commit(next)
}
func (l *Ledger) modify(id string, winner int, remove bool) error {
	l.Lock()
	defer l.Unlock()
	next := append([]Game{}, l.games...)
	for i, g := range next {
		if g.ID != id || !trackedMode(g.Mode) {
			continue
		}
		if remove {
			next = append(next[:i], next[i+1:]...)
			if g.historical() {
				l.excluded[id] = true
				if err := l.commit(next); err != nil {
					delete(l.excluded, id)
					return err
				}
				return nil
			}
		} else {
			if !g.Pending || winner < 1 || winner > 2 {
				return errors.New("invalid winner")
			}
			next[i].Pending = false
			next[i].Winner = winner
		}
		return l.commit(next)
	}
	return errors.New("unknown match")
}
