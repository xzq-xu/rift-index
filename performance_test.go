package main

import (
	"encoding/json"
	"slices"
	"testing"
)

func TestPerformanceSources(t *testing.T) {
	var page regionPage
	if err := json.Unmarshal(testPage(t), &page); err != nil {
		t.Fatal(err)
	}
	var data postGameStats
	if err := json.Unmarshal([]byte(`{"totalDamageDealtToChampions":18300,"damageSelfMitigated":25131,"timeCCingOthers":18,"damageDealtToObjectives":1500,"visionScore":0,"totalHealsOnTeammates":412,"totalDamageShieldedOnTeammates":2456}`), &data); err != nil {
		t.Fatal(err)
	}
	row := page.Games[0].JSON
	row.Participants[0].postGameStats = data
	// Verify that both on-the-wire shapes preserve a reported zero.
	lcu := sample(t)
	lcu.Participants[0].Stats.postGameStats = data
	var regular match
	var regional regionGame
	api := mockReader{"regional": row, "regular": lcu}
	if err := api.get("regular", &regular); err != nil {
		t.Fatal(err)
	}
	if err := api.get("regional", &regional); err != nil {
		t.Fatal(err)
	}
	for _, m := range []match{regular, regional.convert()} {
		g, ok := m.game()
		if !ok {
			t.Fatal("invalid match")
		}
		v := g.Players[0].Metrics
		if len(v) != 7 || v["damage"] != 18300 || v["mitigation"] != 25131 || v["control"] != 18 || v["vision"] != 0 || v["objectives"] != 1500 || v["healing"] != 412 || v["shielding"] != 2456 || len(g.Players[1].Metrics) != 0 {
			t.Fatal(v)
		}
		v["unsupported"] = 1
		if g.valid() {
			t.Fatal("unexpected field accepted")
		}
		delete(v, "unsupported")
		v["damage"] = -1
		if g.valid() {
			t.Fatal("negative metric accepted")
		}
	}
}

func TestSupplementHistoricalKDA(t *testing.T) {
	dir := t.TempDir()
	l, _ := openLedger(dir)
	old, _ := reduced(t, 3).game()
	old.Frames = []Frame{make(Frame, 6)}
	old.Frames[0][0] = [3]int{7, 1, 8}
	old.Players[0].Metrics = map[string]int{"vision": 0}
	if n, e := l.add([]Game{old}); n != 1 || e != nil {
		t.Fatal(n, e)
	}
	rich := reduced(t, 3)
	for i := range rich.Participants {
		d := 2000 + i
		vision := 9
		rich.Participants[i].Stats.TotalDamageDealtToChampions = &d
		rich.Participants[i].Stats.VisionScore = &vision
	}
	slices.Reverse(rich.Participants)
	preview := func() []Game {
		s := l.newScanner(nil, identity{PUUID: "id-1"}, func(report) {})
		s.add(rich, "sgp")
		return s.Games
	}
	games := preview()
	if len(games) != 1 || len(l.games[0].Players[0].Metrics) != 1 {
		t.Fatal("preview changed data or missed richer record")
	}
	if _, e := l.add(append(games, Game{})); e == nil || len(l.games[0].Players[0].Metrics) != 1 {
		t.Fatal("failed import modified ledger")
	}
	if n, e := l.add(games); n != 1 || e != nil {
		t.Fatal(n, e)
	}
	l, _ = openLedger(dir)
	g := l.games[0]
	if len(l.games) != 1 || g.Players[0].Metrics["damage"] != 2000 || g.Players[0].Metrics["vision"] != 0 || g.Players[5].Metrics["damage"] != 2005 || g.Frames[0][0][0] != 7 || len(preview()) != 0 {
		t.Fatal("wrong player, sample or duplicate", g)
	}
	if n, e := l.add([]Game{old}); n != 0 || e != nil || len(l.games[0].Players[0].Metrics) != 2 {
		t.Fatal("inferior export should not overwrite")
	}
	other := games[0]
	other.Players[4].K++
	if _, changed := enrich(old, other); changed {
		t.Fatal("conflicting KDA accepted")
	}
}
