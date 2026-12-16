package main

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func startSnapshot(t *testing.T, n int) snapshot {
	t.Helper()
	var team []map[string]any
	for i := 0; i < 2*n; i++ {
		side := "ORDER"
		if i >= n {
			side = "CHAOS"
		}
		team = append(team, map[string]any{"riotId": fmt.Sprintf("开局玩家%d#1", i), "team": side, "position": []string{"top", "JUNGLE", "mid", "bot", "support"}[i%n], "championName": "Yasuo", "scores": map[string]int{"kills": 21}})
	}
	var s snapshot
	raw := map[string]any{"gameData": map[string]any{"gameMode": "CLASSIC", "mapNumber": 11, "gameTime": 8}, "allPlayers": team}
	if err := (mockReader{"data": raw}).get("data", &s); err != nil {
		t.Fatal(err)
	}
	return s
}
func testQueue(custom bool, queue int) func() reader {
	return func() reader {
		return mockReader{"/lol-gameflow/v1/session": map[string]any{"gameData": map[string]any{"isCustomGame": custom, "gameId": 987654321, "queue": map[string]any{"id": queue}}}}
	}
}

func TestLiveOpeningLifecycle(t *testing.T) {
	for n := 1; n <= 5; n++ {
		l := newTestLedger(t)
		var r recording
		s := startSnapshot(t, n)
		now := time.Now()
		client := testQueue(true, 0)
		l.updateLive(&r, &s, now, client)
		if l.Opening != nil {
			t.Fatal("premature roster")
		}
		s.AllPlayers[0], s.AllPlayers[1] = s.AllPlayers[1], s.AllPlayers[0]
		l.updateLive(&r, &s, now.Add(time.Second), client)
		start := l.Opening
		if start == nil || start.ID != "live-game-987654321" || start.BlueSize != n || len(start.Players) != 2*n || start.Players[0].Position != "TOP" || start.Players[0].Name != "开局玩家0#1" || start.Players[0].Hero != "Yasuo" {
			t.Fatalf("wrong roster %+v", start)
		}
		req := httptest.NewRequest("GET", fmt.Sprintf("%s/api/state?version=%d", home, l.Version), nil)
		req.Header.Set("X-Rift", "1")
		w := httptest.NewRecorder()
		l.serve(w, req)
		body := w.Body.String()
		if !strings.Contains(body, "opening") || strings.Contains(body, "games") || strings.Contains(body, "\"k\"") || len(l.games) > 0 {
			t.Fatal(body)
		}
		l.updateLive(&r, nil, now.Add(4*time.Second), client)
		if l.Opening == nil {
			t.Fatal("short disconnect dropped opening")
		}
		l.updateLive(&r, nil, now.Add(15*time.Second), client)
		if l.Opening != nil || r.last.ID != "" || len(l.games) != 0 {
			t.Fatal("stale opening")
		}
	}
}

func TestOpeningRestrictionsAndDelayedSession(t *testing.T) {
	l := newTestLedger(t)
	now := time.Now()
	for _, q := range []int{420, 2400, 3220} {
		var r recording
		s := startSnapshot(t, 3)
		for i := 0; i < 3; i++ {
			l.updateLive(&r, &s, now, testQueue(q == 3220, q))
		}
		if l.Opening != nil {
			t.Fatal("unsupported queue", q)
		}
	}
	var r recording
	s := startSnapshot(t, 4)
	s.GameData.GameMode = "ARAM"
	s.GameData.MapNumber = 12
	l.updateLive(&r, &s, now, func() reader { return nil })
	l.updateLive(&r, &s, now.Add(time.Second), testQueue(true, 3270))
	if l.Opening != nil {
		t.Fatal("unconfirmed session")
	}
	l.updateLive(&r, &s, now.Add(11*time.Second), testQueue(true, 3270))
	if l.Opening == nil || l.Opening.Mode != "hex" || l.Opening.Players[0].Position != "" {
		t.Fatal("delayed classification")
	}
	if err := json.Unmarshal([]byte(`{"events":{"Events":[{"EventName":"GameEnd"}]}}`), &s); err != nil {
		t.Fatal(err)
	}
	l.updateLive(&r, &s, now.Add(12*time.Second), testQueue(true, 3270))
	if l.Opening != nil {
		t.Fatal("end event ignored")
	}
	var next recording
	bad := startSnapshot(t, 3)
	bad.AllPlayers[4].Team = "ORDER"
	for i := 0; i < 2; i++ {
		l.updateLive(&next, &bad, now, testQueue(true, 0))
	}
	if l.Opening != nil {
		t.Fatal("4v2 must not trigger")
	}
}
