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
		Team, ChampionName, RawChampionName, Position string
		Scores                                        stats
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

// Only the visible line-up belongs in the opening view. Do not send
// in-game statistics, events or account UUIDs from the local client to it.
type Starter struct {
	Name     string `json:"name"`
	Hero     string `json:"hero"`
	Position string `json:"position,omitempty"`
}
type Opening struct {
	ID       string    `json:"id"`
	Time     int64     `json:"time"`
	Mode     string    `json:"mode"`
	BlueSize int       `json:"blueSize"`
	Players  []Starter `json:"players"`
}

func (s snapshot) ended() bool {
	for _, ev := range s.Events.Events {
		if ev.EventName == "GameEnd" {
			return true
		}
	}
	return false
}

func (r *recording) opening(s snapshot) *Opening {
	g := r.last
	if r.custom == nil || !*r.custom || !trackedMode(g.Mode) || !balanced(len(g.Players), g.BlueSize) || g.Winner != 0 || r.ended || s.ended() || len(s.AllPlayers) != len(g.Players) {
		return nil
	}
	positions := map[string]string{}
	for _, p := range s.AllPlayers {
		position := strings.ToUpper(strings.TrimSpace(p.Position))
		switch position {
		case "MID":
			position = "MIDDLE"
		case "BOT":
			position = "BOTTOM"
		case "SUPPORT":
			position = "UTILITY"
		case "TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY":
		default:
			position = ""
		}
		positions[p.name()] = position
	}
	lineup := &Opening{ID: g.ID, Time: g.Time, Mode: g.Mode, BlueSize: g.BlueSize}
	for _, p := range g.Players {
		position, ok := positions[p.Name]
		if !ok || p.Hero == "" {
			return nil
		}
		if g.Mode != "rift" {
			position = ""
		}
		lineup.Players = append(lineup.Players, Starter{p.Name, p.Hero, position})
	}
	return lineup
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
			ID       int
			Type     string
			IsCustom bool
		}
	}
}
type recording struct {
	last     Game
	sampleAt int
	custom   *bool
	ended    bool
	retryAt  time.Time
	seen     time.Time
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
	if strings.EqualFold(d.Queue.Type, "CUSTOM") || d.Queue.IsCustom || d.Queue.ID == 3270 {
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
func (r *recording) observe(g Game) bool {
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
			return false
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
	return true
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
func (l *Ledger) updateLive(r *recording, s *snapshot, now time.Time, gameflow func() reader) {
	hint := "等待对局"
	var opening *Opening
	if s != nil {
		// Include loading, ordinary queues and unclassified games, even
		// before the first complete scoreboard or LCU response arrives.
		l.holdUpdates(now.Add(50 * time.Second))
		g, ok := s.game(now)
		if ok {
			if g.Duration+60 < r.last.Duration || r.ended && !s.ended() && g.Duration < r.last.Duration {
				r.finish(l)
			}
			// During loading a partial scoreboard can temporarily look balanced.
			// Discard partial frames if the active roster changes.
			if r.last.ID != "" && len(g.Players) != len(r.last.Players) {
				*r = recording{}
			}
			first := r.last.ID == ""
			if !r.observe(g) {
				// A roster can also change without a change in headcount.
				*r = recording{}
				r.observe(g)
				first = true
			}
			r.ended = r.ended || s.ended()
			// The client session may become available a few seconds
			// after the live API. Retry only until the queue is known.
			if r.custom == nil && !r.ended && !now.Before(r.retryAt) {
				r.retryAt = now.Add(10 * time.Second)
				if c := gameflow(); c != nil {
					r.classify(c)
				}
			}
			// Wait for two consecutive samples with the same roster
			// before announcing a new match during loading.
			if !first {
				opening = r.opening(*s)
			}
			r.seen = now
			hint = fmt.Sprintf("采集中 · %dv%d · %02d:%02d", g.BlueSize, g.BlueSize, g.Duration/60, g.Duration%60)
			if !trackedMode(r.last.Mode) {
				hint = "普通大乱斗，不计入"
			} else if r.custom != nil && !*r.custom {
				hint = "非自定义局，不计入"
			} else if r.custom == nil {
				hint = "等待客户端确认自定义模式"
			} else if r.ended {
				hint = "对局已结束，等待结算"
			}
		} else {
			hint = "等待双方人数相等的峡谷或海克斯内战"
			if len(s.AllPlayers) > 0 && s.GameData.GameTime > 0 {
				*r = recording{}
			}
		}
	}
	if r.last.ID != "" && now.Sub(r.seen) > 12*time.Second {
		r.finish(l)
	}
	l.Lock()
	if s != nil || r.last.ID == "" {
		l.Opening = opening
	} else {
		hint = "等待对局重新连接"
	}
	l.Live = hint
	l.Unlock()
}

func (l *Ledger) monitor() {
	live := endpoint{2999, "", localHTTP}
	var r recording
	gameflow := func() reader {
		if c, e := discover(); e == nil {
			return c
		}
		return nil
	}
	for {
		var s snapshot
		if err := live.get("/liveclientdata/allgamedata", &s); err != nil {
			l.updateLive(&r, nil, time.Now(), gameflow)
		} else {
			l.updateLive(&r, &s, time.Now(), gameflow)
		}
		if r.last.ID == "" {
			time.Sleep(4 * time.Second)
		} else {
			time.Sleep(time.Second)
		}
	}
}
