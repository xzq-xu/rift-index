package main

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"
)

func reduced(t *testing.T, n int) match {
	t.Helper()
	m := sample(t)
	m.GameID += int64(n)
	m.Participants = slices.DeleteFunc(m.Participants, func(p matchPlayer) bool { return (p.ParticipantID-1)%5 >= n })
	m.ParticipantIdentities = slices.DeleteFunc(m.ParticipantIdentities, func(p matchIdentity) bool { return (p.ParticipantID-1)%5 >= n })
	return m
}

func TestSameSizeHistory(t *testing.T) {
	l := newTestLedger(t)
	var games []match
	for n := 1; n <= 5; n++ {
		m := reduced(t, n)
		if n == 1 {
			m.GameDuration = 76
		}
		for _, mode := range []string{"hex", "rift"} {
			if mode == "rift" {
				m.GameID += 10
				m.GameMode, m.MapID, m.QueueID = "CLASSIC", 11, 0
			}
			g, ok := m.game()
			if !ok || g.Mode != mode || g.BlueSize != n || len(g.Players) != 2*n || g.Players[n].Name != "玩家6#101" || g.Winner != 1 {
				t.Fatalf("cannot convert %dv%d %s: %+v", n, n, mode, g)
			}
			games = append(games, m)
		}
	}
	unequal := reduced(t, 3)
	unequal.GameID += 20
	unequal.Participants[3].TeamID = 100
	unequal.Participants[3].Stats.Win = true
	if _, ok := unequal.game(); ok {
		t.Fatal("4v2 counted as 3v3")
	}
	aram := reduced(t, 4)
	aram.GameID += 20
	aram.GameMode, aram.QueueID = "ARAM", 3220
	if _, ok := aram.game(); ok {
		t.Fatal("ordinary ARAM")
	}
	api := mockReader{
		"/lol-summoner/v1/current-summoner":                                      identity{PUUID: "id-1"},
		"/lol-match-history/v1/products/lol/id-1/matches?begIndex=0&endIndex=19": map[string]any{"games": map[string]any{"games": append(games, aram, unequal)}},
		fmt.Sprintf("/lol-match-history/v1/games/%d", unequal.GameID):            unequal,
	}
	if msg := loadHistory(api, l); len(l.games) != 10 || !strings.Contains(msg, "跳过 1 局") {
		t.Fatal(msg)
	}
	for _, change := range []func(*match){
		func(m *match) { m.GameMode, m.MapID, m.QueueID = "CLASSIC", 10, 0 },
		func(m *match) { m.GameType = "PRACTICE_GAME" },
		func(m *match) { m.GameType = "MATCHED_GAME" },
		func(m *match) { m.GameType, m.QueueID = "", 0 },
		func(m *match) { m.Participants[1].Stats.GameEndedInEarlySurrender = true },
		func(m *match) { m.Participants[0].Stats.Win = false },
		func(m *match) { m.Participants[5].Stats.Win = true },
		func(m *match) { m.Participants = m.Participants[:5] },
		func(m *match) { m.ParticipantIdentities = m.ParticipantIdentities[:5] },
	} {
		m := reduced(t, 3)
		change(&m)
		if _, ok := m.game(); ok {
			t.Fatal("invalid game accepted", m)
		}
	}
}

func TestRegionalSmallGames(t *testing.T) {
	var page regionPage
	if err := json.Unmarshal(testPage(t), &page); err != nil {
		t.Fatal(err)
	}
	row := page.Games[0].JSON
	row.Participants = append(row.Participants[:3:3], row.Participants[5:8]...)
	s := newTestLedger(t).newScanner(nil, identity{PUUID: "id-1"}, func(report) {})
	s.add(row.convert(), "sgp")
	row.GameID++
	row.Participants[2].Kills = nil
	row.Participants[5].Kills = nil
	s.add(row.convert(), "sgp")
	if len(s.Games) != 1 || s.Games[0].BlueSize != 3 || s.Skipped != 1 {
		t.Fatalf("incomplete 3v3 must not become 2v2: %+v", s.report)
	}
}

func TestSmallLiveMatch(t *testing.T) {
	var all []map[string]any
	for _, id := range []int{1, 2, 3, 6, 7, 8} {
		side := "ORDER"
		if id > 5 {
			side = "CHAOS"
		}
		all = append(all, map[string]any{"team": side, "riotId": fmt.Sprintf("玩家%d#101", id), "championName": "Yasuo", "scores": stats{Kills: id}})
	}
	raw := map[string]any{"activePlayer": identity{RiotId: "玩家7#101"}, "gameData": map[string]any{"gameMode": "ARAM", "mapNumber": 12, "gameTime": 650}, "allPlayers": all, "events": map[string]any{"Events": []any{map[string]any{"EventName": "GameEnd", "Result": "Lose"}}}}
	var snap snapshot
	if err := (mockReader{"live": raw}).get("live", &snap); err != nil {
		t.Fatal(err)
	}
	g, ok := snap.game(time.UnixMilli(1797383450000))
	if !ok || g.BlueSize != 3 || g.Winner != 1 {
		t.Fatal(g)
	}
	snap.AllPlayers[2].Team = "CHAOS"
	if _, ok = snap.game(time.Now()); ok {
		t.Fatal("2v4 accepted")
	}
	l := newTestLedger(t)
	var r recording
	flow := func(queue int) mockReader {
		return mockReader{"/lol-gameflow/v1/session": map[string]any{"gameData": map[string]any{"gameId": 9876543213, "queue": map[string]any{"id": queue}}}}
	}
	for _, q := range []int{3220, 2400} {
		r.observe(g)
		r.classify(flow(q))
		r.finish(l)
		if len(l.games) != 0 {
			t.Fatal("untracked mode saved", q)
		}
	}
	r.observe(g)
	r.classify(flow(3270))
	g.Players = slices.Clone(g.Players)
	g.Players[0], g.Players[1] = g.Players[1], g.Players[0]
	g.Duration += 30
	r.observe(g)
	if r.last.Mode != "hex" || r.last.Players[0].K != 1 || len(r.last.Frames) != 1 || len(r.last.Frames[0]) != 6 {
		t.Fatal("bad sampled frames", r.last)
	}
	h, _ := reduced(t, 3).game()
	h.Players[0], h.Players[1] = h.Players[1], h.Players[0]
	if _, e := l.add([]Game{r.last, h}); e != nil || len(l.games) != 1 || len(l.games[0].Frames) != 1 || l.games[0].Frames[0][0][0] != 2 {
		t.Fatal("3v3 history merge", e)
	}
	h.Frames = []Frame{make(Frame, 10)}
	if h.valid() {
		t.Fatal("wrong frame length")
	}
	h.Frames = nil
	h.BlueSize = 0
	if h.valid() {
		t.Fatal("missing team boundary")
	}
}

func TestRematchesAndOldLedger(t *testing.T) {
	dir := t.TempDir()
	l, _ := openLedger(dir)
	legacy, _ := sample(t).game()
	legacy.BlueSize = 0
	aram := legacy
	aram.Mode, aram.ID = "aram", "old-aram"
	if err := l.commit([]Game{legacy, aram}); err != nil {
		t.Fatal(err)
	}
	l, err := openLedger(dir)
	if err != nil || len(l.games) != 2 {
		t.Fatal("old data", err)
	}
	a, _ := reduced(t, 1).game()
	a.Source, a.ID, a.Duration = "live", "live-game-1", 70
	b := a
	b.ID = "live-game-2"
	b.Time += 120000
	if n, e := l.add([]Game{a, b}); n != 2 || e != nil {
		t.Fatal("rematches merged", n, e)
	}
	for _, path := range []string{"/api/state", "/api/share"} {
		req := httptest.NewRequest("GET", home+path, nil)
		req.Header.Set("X-Rift", "1")
		w := httptest.NewRecorder()
		l.serve(w, req)
		body := w.Body.String()
		if w.Code != 200 || strings.Contains(body, aram.ID) || !strings.Contains(body, legacy.ID) || !strings.Contains(body, a.ID) || !strings.Contains(body, b.ID) {
			t.Fatal(path, w.Code)
		}
	}
}
