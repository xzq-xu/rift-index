package main

import (
	"fmt"
	"slices"
	"strings"
	"time"
)

type snapshot struct {
	ActivePlayer identity
	AllPlayers   []struct {
		identity
		Team, ChampionName, RawChampionName string
		Scores                              stats
	}
	GameData struct {
		GameTime  float64
		GameMode  string
		MapNumber int
	}
	Events struct {
		Events []struct{ EventName, Result string }
	}
}

func (s snapshot) game(now time.Time) (Game, bool) {
	d := s.GameData
	g := Game{Mode: mode(d.GameMode, d.MapNumber, 0), Duration: int(d.GameTime), Time: now.UnixMilli() - int64(d.GameTime*1000), Source: "live", Pending: true}
	g.ID = fmt.Sprintf("live-%d", g.Time)
	g.BlueSize = len(s.AllPlayers) / 2
	if !balanced(len(s.AllPlayers), g.BlueSize) || g.Mode == "" {
		return Game{}, false
	}
	side := 0
	for i, t := range []string{"ORDER", "CHAOS"} {
		for _, p := range s.AllPlayers {
			if p.Team != t {
				continue
			}
			if p.name() == s.ActivePlayer.name() || p.SummonerName != "" && p.SummonerName == s.ActivePlayer.SummonerName && s.ActivePlayer.RiotId == "" {
				side = i + 1
			}
			h := hero(p.ChampionName)
			if heroNames[strings.ToLower(h)] == "" && p.RawChampionName != "" {
				h = hero(p.RawChampionName)
			}
			g.Players = append(g.Players, Player{Name: p.name(), Hero: h, K: p.Scores.Kills, D: p.Scores.Deaths, A: p.Scores.Assists})
		}
		if len(g.Players) != g.BlueSize*(i+1) {
			return Game{}, false
		}
	}
	for _, e := range s.Events.Events {
		if e.EventName == "GameEnd" && side != 0 {
			switch e.Result {
			case "Win", "Victory":
				g.Winner = side
			case "Lose", "Loss", "Defeat":
				g.Winner = 3 - side
			}
		}
	}
	// Some clients label the Hextech map as ARAM until the queue is read.
	return g, g.validRecord()
}

type flow struct {
	GameData struct {
		GameID       int64
		IsCustomGame *bool
		Queue        struct {
			ID   int
			Type string
		}
	}
}
type recording struct {
	last     Game
	sampleAt int
	custom   *bool
}

func (r *recording) classify(c reader) {
	var f flow
	if c.get("/lol-gameflow/v1/session", &f) != nil {
		return
	}
	d := f.GameData
	r.custom = d.IsCustomGame
	if d.GameID > 0 {
		r.last.ID = fmt.Sprintf("live-game-%d", d.GameID)
	}
	if d.Queue.Type == "CUSTOM" || d.Queue.ID == 3270 {
		yes := true
		r.custom = &yes
	}
	if d.Queue.ID == 3220 {
		r.last.Mode = "aram"
	}
	if d.Queue.ID == 2400 {
		no := false
		r.custom = &no
	}
	if d.Queue.ID == 3270 || d.Queue.ID == 2400 {
		r.last.Mode = "hex"
	}
}
func (r *recording) observe(g Game) {
	if r.last.ID != "" {
		g.ID = r.last.ID
		g.Time = r.last.Time
		g.Mode = r.last.Mode
		if r.last.Winner != 0 {
			g.Winner = r.last.Winner
		}
		// Keep a stable row order even when the client reorders players.
		order := align(r.last, g)
		if order == nil {
			return
		}
		sorted := make([]Player, len(g.Players))
		for i, j := range order {
			sorted[i] = g.Players[j]
		}
		g.Players = sorted
		g.Frames = r.last.Frames
	}
	if g.Duration >= r.sampleAt+30 && len(g.Frames) < 500 {
		f := make(Frame, len(g.Players))
		for i, p := range g.Players {
			f[i] = [3]int{p.K, p.D, p.A}
		}
		if len(g.Frames) == 0 || !slices.Equal(g.Frames[len(g.Frames)-1], f) {
			g.Frames = append(g.Frames, f)
		}
		r.sampleAt = g.Duration
	}
	r.last = g
}
func (r *recording) finish(l *Ledger) {
	g := r.last
	if trackedMode(g.Mode) && (g.Winner != 0 || g.Duration >= 180) && (r.custom == nil || *r.custom) {
		g.Pending = r.custom == nil || g.Winner == 0
		_, _ = l.add([]Game{g})
		// Allow time for the career tab to publish the result.
		time.AfterFunc(15*time.Second, l.syncHistory)
	}
	*r = recording{}
}
func (l *Ledger) monitor() {
	live := endpoint{2999, "", localHTTP}
	var r recording
	var seen time.Time
	for {
		var s snapshot
		err := live.get("/liveclientdata/allgamedata", &s)
		now := time.Now()
		hint := "等待对局"
		if err == nil {
			g, ok := s.game(now)
			if ok {
				if g.Duration+60 < r.last.Duration {
					r.finish(l)
				}
				// During loading a partial scoreboard can temporarily look balanced.
				// Discard partial frames if the active roster changes.
				if r.last.ID != "" && len(g.Players) != len(r.last.Players) {
					r = recording{}
				}
				first := r.last.ID == ""
				r.observe(g)
				if first {
					if c, e := discover(); e == nil {
						r.classify(c)
					}
				}
				seen = now
				hint = fmt.Sprintf("采集中 · %dv%d · %02d:%02d", g.BlueSize, g.BlueSize, g.Duration/60, g.Duration%60)
				if !trackedMode(r.last.Mode) {
					hint = "普通大乱斗，不计入"
				} else if r.custom != nil && !*r.custom {
					hint = "非自定义局，不计入"
				}
			} else {
				hint = "等待双方人数相等的峡谷或海克斯内战"
				if len(s.AllPlayers) > 0 && s.GameData.GameTime > 0 {
					r = recording{}
				}
			}
		}
		if r.last.ID != "" && now.Sub(seen) > 12*time.Second {
			r.finish(l)
		}
		l.Lock()
		l.Live = hint
		l.Unlock()
		if r.last.ID == "" {
			time.Sleep(4 * time.Second)
		} else {
			time.Sleep(time.Second)
		}
	}
}
