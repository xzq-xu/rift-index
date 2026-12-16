package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func testPage(t *testing.T) []byte {
	t.Helper()
	m := sample(t)
	var players []any
	for _, p := range m.Participants {
		players = append(players, map[string]any{"participantId": p.ParticipantID, "puuid": fmt.Sprintf("id-%d", p.ParticipantID), "riotIdGameName": fmt.Sprintf("玩家%d", p.ParticipantID), "riotIdTagline": "101", "championId": p.ChampionID, "teamId": p.TeamID, "kills": p.Stats.Kills, "deaths": p.Stats.Deaths, "assists": p.Stats.Assists, "win": p.Stats.Win})
	}
	b, e := json.Marshal(map[string]any{"games": []any{map[string]any{"json": map[string]any{"participants": players, "gameCreation": m.GameCreation, "gameDuration": m.GameDuration, "gameId": m.GameID, "gameMode": "KIWI", "queueId": 3270, "gameType": "CUSTOM_GAME", "mapId": 12, "platformId": "HN1"}}}})
	if e != nil {
		t.Fatal(e)
	}
	return b
}

func TestRegionPage(t *testing.T) {
	me := identity{PUUID: "id-1"}
	m := mockReader{
		"/lol-summoner/v1/current-summoner": me,
		"/entitlements/v1/token":            map[string]any{"issuer": "http://hn1-bcs-internal.lol.qq.com:28088", "accessToken": "test-session"},
	}
	calls := 0
	client := &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.URL.Host != "hn1-k8s-sgp.lol.qq.com:21019" || r.URL.Scheme != "https" || r.Method != "GET" || r.URL.Path != "/match-history-query/v1/products/lol/player/id-1/SUMMARY" || r.URL.Query().Get("startIndex") != "20" || r.URL.Query().Get("count") != "20" {
			t.Fatal("wrong destination or page")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(string(testPage(t))))}, nil
	})}
	a := archive{client: m, http: client, me: me}
	page, e := a.page(context.Background(), 20, 20)
	if e != nil || len(page) != 1 {
		t.Fatalf("got %d games, error %v", len(page), e)
	}
	g, ok := page[0].game()
	if !ok || !page[0].includes(me) || g.Mode != "hex" || g.Players[4].Name != "玩家5#101" || g.Players[5].K != 6 || g.Winner != 1 {
		t.Fatalf("region score conversion failed %+v", g)
	}
	m["/lol-summoner/v1/current-summoner"] = identity{PUUID: "another-player"}
	if _, e = a.page(context.Background(), 0, 20); e == nil || calls != 1 {
		t.Error("continued after account switch")
	}
	m["/lol-summoner/v1/current-summoner"] = me
	for _, issuer := range []string{"https://hn1-bcs-internal.lol.qq.com.example.net", "https://unknown-bcs-internal.lol.qq.com", "https://nj100-bcs-internal.lol.qq.com"} {
		m["/entitlements/v1/token"] = map[string]any{"issuer": issuer, "accessToken": "test-session"}
		if _, e = a.page(context.Background(), 0, 20); e == nil || calls != 1 {
			t.Error("unexpected destination", issuer)
		}
	}
}

func TestRegionalReference(t *testing.T) {
	dir := os.Getenv("RIFT_FIXTURES")
	if dir == "" {
		t.Skip("optional SGP sample")
	}
	b, e := os.ReadFile(dir + "/sgp-match-history-summary.json")
	if e != nil {
		t.Fatal(e)
	}
	var data regionPage
	if e = json.Unmarshal(b, &data); e != nil || len(data.Games) == 0 {
		t.Fatal(e)
	}
	m := data.Games[0].JSON.convert()
	if len(m.Participants) != 10 || m.custom() {
		t.Fatal("unexpected regional match")
	}
	m.GameType = "CUSTOM_GAME"
	if g, ok := m.game(); !ok || g.Mode != "hex" || len(g.Players) != 10 || g.Players[0].Name == "" {
		t.Error("could not convert regional reference")
	}
}
func TestPreview(t *testing.T) {
	l := newTestLedger(t)
	game := sample(t)
	g, _ := game.game()
	if _, e := l.add([]Game{g}); e != nil {
		t.Fatal(e)
	}
	var events []report
	scan := l.newScanner(nil, identity{PUUID: "id-1"}, func(r report) { events = append(events, r) })
	scan.page = func(ctx context.Context, start, count int) ([]match, error) {
		out := make([]match, 0, count)
		if start == 20 {
			count = 3
		}
		for i := start; i < start+count; i++ {
			m := sample(t)
			m.GameID += int64(i)
			m.GameCreation -= int64(i) * 7200_000
			switch i {
			case 1:
				m.GameType = "MATCHED_GAME"
			case 2:
				m.ParticipantIdentities = m.ParticipantIdentities[:9]
			case 3:
				m.Participants = m.Participants[:9]
			case 4:
				m.GameDuration = 95
				m.EndOfGameResult = "Abort_TooFewPlayers"
			}
			out = append(out, m)
		}
		return out, nil
	}
	scan.scan(context.Background(), scanRequest{Limit: 100})
	end := events[len(events)-1]
	if len(l.games) != 1 || end.Known != 1 || end.Skipped != 4 || len(end.Games) != 18 || end.Read != 23 || !end.Done || !strings.Contains(end.Message, "最早记录") {
		t.Fatalf("unexpected preview %+v", end)
	}
	for _, event := range events[:len(events)-1] {
		if len(event.Games) != 0 {
			t.Fatal("progress must not stream raw data")
		}
	}
	if n, e := l.add(end.Games); n != 18 || e != nil || len(l.games) != 19 || l.games[0].Time >= l.games[1].Time {
		t.Fatal("import order")
	}
	if n, _ := l.add(end.Games); n != 0 {
		t.Error("double counted")
	}
}
func TestBackfillCanStop(t *testing.T) {
	l := newTestLedger(t)
	for _, repeat := range []bool{false, true} {
		scan := l.newScanner(nil, identity{PUUID: "id-1"}, func(r report) {})
		scan.page = func(ctx context.Context, start, count int) ([]match, error) {
			if start > 0 && !repeat {
				return nil, errors.New("失败")
			}
			var out []match
			for i := 0; i < count; i++ {
				m := sample(t)
				m.GameID += int64(i)
				out = append(out, m)
			}
			return out, nil
		}
		scan.scan(context.Background(), scanRequest{Limit: 100})
		if len(scan.Games) != 20 || !scan.Done {
			t.Fatal("partial page lost")
		}
		if repeat && (!strings.Contains(scan.Message, "重复页") || scan.Repeated != 20) {
			t.Fatal("repeated page not detected")
		}
		if !repeat && !strings.Contains(scan.Message, "第 21 场") {
			t.Fatal("failure not reported")
		}
	}
}
func TestByID(t *testing.T) {
	l := newTestLedger(t)
	m := sample(t)
	other := sample(t)
	other.GameID++
	other.ParticipantIdentities = other.ParticipantIdentities[:9]
	api := mockReader{"/lol-match-history/v1/games/9876543210": m, "/lol-match-history/v1/games/9876543211": other}
	s := l.newScanner(api, identity{PUUID: "id-1"}, func(r report) {})
	s.scan(context.Background(), scanRequest{IDs: []string{"9876543210", "9876543210", "9876543211", "9876543212"}})
	if len(s.Games) != 1 || s.Repeated != 1 || s.Skipped != 1 || len(s.Missing) != 1 || s.Read != 4 || len(l.games) != 0 {
		t.Fatalf("ID batch %+v", s.report)
	}
}
func TestBadHistoryRequest(t *testing.T) {
	l := newTestLedger(t)
	for _, body := range []string{`{"limit":1000}`, `{"limit":100,"ids":["22"]}`, `{"ids":["../"]}`, `{}`} {
		r := httptest.NewRequest("POST", home+"/api/backfill", strings.NewReader(body))
		r.Header.Set("X-Rift", "1")
		w := httptest.NewRecorder()
		l.serve(w, r)
		if w.Code != 400 {
			t.Error("unexpectedly accepted", body)
		}
	}
}
