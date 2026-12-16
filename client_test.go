package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

type mockReader map[string]any

func (m mockReader) get(path string, out any) error {
	val, ok := m[path]
	if !ok {
		return errors.New("missing fixture")
	}
	data, err := json.Marshal(val)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, out)
}
func sample(t *testing.T) match {
	t.Helper()
	var players, identities []any
	for i := 1; i <= 10; i++ {
		team := 100
		if i > 5 {
			team = 200
		}
		players = append(players, map[string]any{"participantId": i, "championId": 157, "teamId": team, "stats": map[string]any{"kills": i, "deaths": 11 - i, "assists": 3, "win": i <= 5}})
		identities = append([]any{map[string]any{"participantId": i, "player": map[string]any{"gameName": fmt.Sprintf("玩家%d", i), "tagLine": "101", "puuid": fmt.Sprintf("id-%d", i)}}}, identities...)
	}
	data := map[string]any{"gameCreation": int64(1797382800000), "gameDuration": 1509, "gameId": 9876543210, "platformId": "HN1", "gameMode": "KIWI", "queueId": 3270, "gameType": "CUSTOM_GAME", "mapId": 12, "participantIdentities": identities, "participants": players}
	var m match
	if err := (mockReader{"game": data}).get("game", &m); err != nil {
		t.Fatal(err)
	}
	return m
}
func newTestLedger(t *testing.T) *Ledger {
	t.Helper()
	l, e := openLedger(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	return l
}
func TestCustomMatch(t *testing.T) {
	m := sample(t)
	g, ok := m.game()
	if !ok || g.Mode != "hex" || g.ID != "HN1-9876543210" || g.Winner != 1 || g.Players[0].Name != "玩家1#101" || g.Players[9].Hero != "Yasuo" {
		t.Fatalf("parse: %+v", g)
	}
	m.GameMode = "CLASSIC"
	m.QueueID = 0
	m.MapID = 11
	if g, ok = m.game(); !ok || g.Mode != "rift" {
		t.Fatal("rift")
	}
	m.GameType = "MATCHED_GAME"
	if _, ok = m.game(); ok {
		t.Fatal("ordinary match accepted")
	}
	m.GameType = "CUSTOM_GAME"
	m.EndOfGameResult = "Abort_TooFewPlayers"
	if _, ok = m.game(); ok {
		t.Fatal("aborted match accepted")
	}
	m.EndOfGameResult = "GameComplete"
	m.Participants = m.Participants[1:]
	if _, ok = m.game(); ok {
		t.Fatal("accepted 9 players")
	}
}
func TestHistory(t *testing.T) {
	l := newTestLedger(t)
	m := sample(t)
	brief := m
	brief.Participants = m.Participants[:1]
	ordinary := m
	ordinary.GameType = "MATCHED_GAME"
	ordinary.GameID++
	api := mockReader{
		"/lol-summoner/v1/current-summoner":                                      map[string]any{"gameName": "玩家1", "puuid": "id-1"},
		"/lol-match-history/v1/products/lol/id-1/matches?begIndex=0&endIndex=19": map[string]any{"games": map[string]any{"games": []match{brief, ordinary}}},
		"/lol-match-history/v1/games/9876543210":                                 m,
	}
	msg := loadHistory(api, l)
	if !strings.Contains(msg, "更新 1 局") || len(l.games) != 1 {
		t.Fatalf("first sync: %s", msg)
	}
	if !strings.Contains(loadHistory(api, l), "更新 0 局") {
		t.Fatal("not idempotent")
	}
	if !strings.Contains(lookupGame(api, l, "9876543210"), "已在") {
		t.Fatal("game ID lookup")
	}
	if err := l.modify(l.games[0].ID, 0, true); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(loadHistory(api, l), "更新 0 局") || len(l.games) != 0 {
		t.Fatal("removed game automatically re-imported")
	}
	if !strings.Contains(lookupGame(api, l, "9876543210"), "已更新") {
		t.Fatal("explicit reimport")
	}
	api["/lol-summoner/v1/current-summoner"] = identity{PUUID: "nonparticipant"}
	if !strings.Contains(lookupGame(api, l, "9876543210"), "仅可") {
		t.Fatal("not my match")
	}
}
func TestRecording(t *testing.T) {
	var all []map[string]any
	for i := 1; i <= 10; i++ {
		team := "ORDER"
		if i > 5 {
			team = "CHAOS"
		}
		all = append(all, map[string]any{"riotId": fmt.Sprintf("玩家%d#101", i), "team": team, "championName": "疾风剑豪", "scores": map[string]int{"kills": i, "deaths": 2, "assists": 7}})
	}
	raw := map[string]any{"activePlayer": map[string]any{"riotId": "玩家9#101"}, "gameData": map[string]any{"gameMode": "KIWI", "gameTime": 1500.5, "mapNumber": 12}, "allPlayers": all, "events": map[string]any{"Events": []any{map[string]any{"EventName": "GameEnd", "Result": "Lose"}}}}
	var s snapshot
	if err := (mockReader{"live": raw}).get("live", &s); err != nil {
		t.Fatal(err)
	}
	g, ok := s.game(time.UnixMilli(1797384300500))
	if !ok || g.Winner != 1 || g.Players[0].Hero != "Yasuo" || g.Time != 1797382800000 {
		t.Fatalf("%+v", g)
	}
	var r recording
	r.observe(g)
	r.classify(mockReader{"/lol-gameflow/v1/session": map[string]any{"gameData": map[string]any{"gameId": 9876543210, "isCustomGame": true}}})
	if r.custom == nil || !*r.custom || r.last.ID != "live-game-9876543210" {
		t.Fatal("no ID")
	}
	all[0], all[1] = all[1], all[0]
	if err := (mockReader{"live": raw}).get("live", &s); err != nil {
		t.Fatal(err)
	}
	g, _ = s.game(time.UnixMilli(1797384300500))
	r.observe(g)
	if r.last.Players[0].K != 1 || len(r.last.Frames) != 1 {
		t.Fatal("snapshot order")
	}
	l := newTestLedger(t)
	if _, err := l.add([]Game{r.last}); err != nil {
		t.Fatal(err)
	}
	history, _ := sample(t).game()
	history.Players[0], history.Players[1] = history.Players[1], history.Players[0]
	if _, err := l.add([]Game{history}); err != nil {
		t.Fatal(err)
	}
	if len(l.games) != 1 || l.games[0].Pending || l.games[0].Source != "lcu" || l.games[0].Frames[0][0][0] != 2 {
		t.Fatal("history did not merge with live")
	}
}
func TestStore(t *testing.T) {
	dir := t.TempDir()
	l, _ := openLedger(dir)
	g, _ := sample(t).game()
	g.Winner = 0
	g.Pending = true
	g.Source = "live"
	if n, e := l.add([]Game{g, g}); n != 1 || e != nil {
		t.Fatal(n, e)
	}
	if e := l.modify(g.ID, 2, false); e != nil {
		t.Fatal(e)
	}
	l, e := openLedger(dir)
	if e != nil || len(l.games) != 1 || l.games[0].Winner != 2 || l.games[0].Pending {
		t.Fatal("persistence")
	}
	if _, e := l.add([]Game{{}}); e == nil {
		t.Fatal("invalid games accepted")
	}
	if e = l.modify(g.ID, 0, true); e != nil || len(l.games) != 0 {
		t.Fatal("remove")
	}
}
func TestLocalAPI(t *testing.T) {
	l := newTestLedger(t)
	for _, h := range []string{"http://invalid.test", home} {
		r := httptest.NewRequest("GET", home+"/api/state", nil)
		r.Header.Set("Origin", h)
		r.Header.Set("X-Rift", "1")
		w := httptest.NewRecorder()
		l.serve(w, r)
		if h != home && w.Code != 403 || h == home && w.Code != 200 {
			t.Error(w.Code)
		}
	}
}
func TestReferencePayloads(t *testing.T) {
	dir := os.Getenv("RIFT_FIXTURES")
	if dir == "" {
		t.Skip("optional external fixtures")
	}
	for _, name := range []string{"client-list-gz100", "match-list", "match-game", "sample"} {
		data, err := os.ReadFile(dir + "/" + name + ".json")
		if err != nil {
			t.Fatal(err)
		}
		switch name {
		case "match-game":
			var m match
			if err = json.Unmarshal(data, &m); err == nil {
				if len(m.Participants) != 10 || m.custom() {
					t.Fatal("unexpected match")
				}
				m.GameType = "CUSTOM_GAME"
				if _, ok := m.game(); !ok {
					t.Error("unable to convert fixture")
				}
			}
		case "sample":
			var s snapshot
			err = json.Unmarshal(data, &s)
			if s.GameData.MapNumber != 11 {
				t.Error("map")
			}
		default:
			var page struct{ Games struct{ Games []match } }
			err = json.Unmarshal(data, &page)
			if len(page.Games.Games) == 0 {
				t.Error("empty page")
			}
			if name == "client-list-gz100" {
				g := page.Games.Games[1]
				if mode(g.GameMode, g.MapID, g.QueueID) != "hex" || g.custom() {
					t.Error("aborted hextech")
				}
			}
		}
		if err != nil {
			t.Error(name, err)
		}
	}
}
