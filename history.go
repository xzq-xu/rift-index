package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"
)

// A manual history search uses only the currently authenticated player's
// region. The browser supplies neither a URL nor an account identifier.
var shardNames = map[string]string{
	"HN1": "hn1-k8s", "HN10": "hn10-k8s", "BGP2": "bgp2-k8s",
	"TJ100": "tj100", "TJ101": "tj101", "NJ100": "nj100", "GZ100": "gz100", "CQ100": "cq100",
}
var accountID = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,128}$`)
var numericID = regexp.MustCompile(`^[1-9][0-9]{0,17}$`)

var regionHTTP = &http.Client{
	Timeout:       12 * time.Second,
	Transport:     &http.Transport{IdleConnTimeout: 20 * time.Second, MaxConnsPerHost: 1},
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

func regionName(issuer string) string {
	u, e := url.Parse(issuer)
	if e != nil || u.User != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return ""
	}
	host := strings.ToLower(u.Hostname())
	if !strings.HasSuffix(host, ".lol.qq.com") {
		return ""
	}
	id, _, _ := strings.Cut(host, "-")
	return strings.ToUpper(id)
}

// The regional summary embeds both the scoreboard and identities in
// participants, whereas the desktop client uses two arrays.
type regionGame struct {
	match
	Participants []struct {
		identity
		postGameStats
		ParticipantID, ChampionID, TeamID int
		Kills, Deaths, Assists            *int
		Win                               *bool
		GameEndedInEarlySurrender         bool
	}
}

func (g regionGame) convert() match {
	m := g.match
	m.Participants = nil
	m.ParticipantIdentities = nil
	for _, p := range g.Participants {
		if p.Kills == nil || p.Deaths == nil || p.Assists == nil || p.Win == nil {
			// An incomplete 5v5 must never be counted as a smaller game.
			m.Participants = nil
			m.ParticipantIdentities = nil
			return m
		}
		m.ParticipantIdentities = append(m.ParticipantIdentities, matchIdentity{p.ParticipantID, p.identity})
		m.Participants = append(m.Participants, matchPlayer{p.ParticipantID, p.ChampionID, p.TeamID, stats{
			postGameStats: p.postGameStats,
			Kills:         *p.Kills, Deaths: *p.Deaths, Assists: *p.Assists, Win: *p.Win,
			GameEndedInEarlySurrender: p.GameEndedInEarlySurrender,
		}})
	}
	return m
}

type regionPage struct{ Games []struct{ JSON regionGame } }
type archive struct {
	client reader
	http   *http.Client
	me     identity
	shard  string
}

var errBusy = errors.New("大区战绩服务繁忙")

func (a *archive) page(ctx context.Context, start, count int) ([]match, error) {
	var auth struct{ Issuer, AccessToken string }
	if !accountID.MatchString(a.me.PUUID) {
		return nil, errors.New("无法确认登录账号")
	}
	if err := a.client.get("/entitlements/v1/token", &auth); err != nil || auth.AccessToken == "" {
		return nil, errors.New("大区登录状态不可用")
	}
	region := regionName(auth.Issuer)
	host, ok := shardNames[region]
	if !ok {
		return nil, errors.New("无法识别当前国服大区")
	}
	if a.shard != "" && region != a.shard {
		return nil, errors.New("登录大区已变化")
	}
	a.shard = region
	var current identity
	if err := a.client.get("/lol-summoner/v1/current-summoner", &current); err != nil || current.PUUID != a.me.PUUID {
		return nil, errors.New("登录账号已变化或连接已中断")
	}
	addr := fmt.Sprintf("https://%s-sgp.lol.qq.com:21019/match-history-query/v1/products/lol/player/%s/SUMMARY?startIndex=%d&count=%d", host, a.me.PUUID, start, count)
	req, e := http.NewRequestWithContext(ctx, http.MethodGet, addr, nil)
	if e != nil {
		return nil, errors.New("无法创建大区战绩请求")
	}
	req.Header.Set("Authorization", "Bearer "+auth.AccessToken)
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "RiftIndex/"+strings.TrimPrefix(version, "v"))
	resp, e := a.http.Do(req)
	if e != nil {
		return nil, errors.New("大区战绩服务连接失败")
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusOK:
	case 502, 503, 504:
		return nil, errBusy
	case 429:
		return nil, errors.New("大区请求频率受限，请稍后再查")
	case 401, 403:
		return nil, errors.New("当前会话没有大区战绩读取权限")
	default:
		return nil, fmt.Errorf("大区战绩服务返回 %d", resp.StatusCode)
	}
	var body regionPage
	if err := json.NewDecoder(io.LimitReader(resp.Body, 16<<20)).Decode(&body); err != nil || body.Games == nil {
		return nil, errors.New("大区战绩格式无法识别")
	}
	entries := make([]match, 0, len(body.Games))
	for _, entry := range body.Games {
		m := entry.JSON.convert()
		if m.PlatformID == "" {
			m.PlatformID = region
		}
		if !strings.EqualFold(m.PlatformID, region) {
			return nil, errors.New("返回对局与登录大区不一致")
		}
		m.PlatformID = region
		entries = append(entries, m)
	}
	return entries, nil
}

type scanRequest struct {
	Limit int      `json:"limit"`
	IDs   []string `json:"ids"`
}

func (p scanRequest) valid() bool {
	if len(p.IDs) == 0 {
		return p.Limit == 50 || p.Limit == 100 || p.Limit == 200 || p.Limit == 500
	}
	if len(p.IDs) > 100 || p.Limit != 0 {
		return false
	}
	for _, id := range p.IDs {
		if !numericID.MatchString(id) {
			return false
		}
	}
	return true
}

type report struct {
	Read     int      `json:"read"`
	Total    int      `json:"total"`
	Known    int      `json:"known"`
	Skipped  int      `json:"skipped"`
	Repeated int      `json:"repeated"`
	Missing  []string `json:"missing,omitempty"`
	From     int64    `json:"from"`
	Account  string   `json:"account"`
	Message  string   `json:"message"`
	Games    []Game   `json:"games,omitempty"`
	Done     bool     `json:"done"`
}
type scanner struct {
	report
	me       identity
	known    map[string]Game
	seen     map[string]bool
	client   reader
	progress func(report)
	page     func(context.Context, int, int) ([]match, error)
}

func (l *Ledger) newScanner(client reader, me identity, progress func(report)) *scanner {
	s := &scanner{me: me, client: client, seen: map[string]bool{}, known: map[string]Game{}, progress: progress}
	s.Account = me.name()
	l.Lock()
	for id := range l.excluded {
		s.known[id] = Game{}
	}
	for _, g := range l.games {
		if trackedMode(g.Mode) && g.historical() && !g.Pending {
			if _, excluded := l.excluded[g.ID]; !excluded {
				s.known[g.ID] = g
			}
		}
	}
	l.Unlock()
	a := archive{client: client, me: me, http: regionHTTP}
	s.page = a.page
	return s
}
func (s *scanner) add(m match, src string) {
	if m.GameCreation > 0 && (s.From == 0 || s.From > m.GameCreation) {
		s.From = m.GameCreation
	}
	if m.GameID <= 0 {
		s.Skipped++
		return
	}
	if s.seen[m.id()] {
		s.Repeated++
		return
	}
	s.seen[m.id()] = true
	if !m.custom() {
		s.Skipped++
		return
	}
	old, known := s.known[m.id()]
	if known && old.ID == "" {
		s.Known++
		return
	}
	if !m.includes(s.me) {
		s.Skipped++
		return
	}
	g, ok := m.game()
	if !ok {
		s.Skipped++
		return
	}
	g.Source = src
	if known {
		if _, changed := enrich(old, g); !changed {
			s.Known++
			return
		}
	}
	s.Games = append(s.Games, g)
}
func (s *scanner) update(msg string) {
	r := s.report
	r.Message = msg
	r.Games = nil
	s.progress(r)
}
func pause(ctx context.Context, d time.Duration) bool {
	select {
	case <-ctx.Done():
		return false
	case <-time.After(d):
		return true
	}
}
func (s *scanner) scan(ctx context.Context, p scanRequest) {
	if len(p.IDs) > 0 {
		s.Total = len(p.IDs)
		tried := map[string]bool{}
		for _, id := range p.IDs {
			if ctx.Err() != nil {
				return
			}
			if tried[id] {
				s.Repeated++
				s.Read++
				continue
			}
			tried[id] = true
			s.update("正在补查对局 " + id)
			if s.Read > 0 && !pause(ctx, 200*time.Millisecond) {
				return
			}
			s.Read++
			var m match
			if err := s.client.get("/lol-match-history/v1/games/"+id, &m); err != nil || fmt.Sprint(m.GameID) != id {
				s.Missing = append(s.Missing, id)
				continue
			}
			s.add(m, "lcu")
		}
		s.Message = "已查完所选对局 ID"
	} else {
		s.Total = p.Limit
		size := 20
		for s.Read < s.Total {
			if ctx.Err() != nil {
				return
			}
			count := min(size, s.Total-s.Read)
			s.update(fmt.Sprintf("正在查第 %d 至 %d 场", s.Read+1, s.Read+count))
			batch, e := s.page(ctx, s.Read, count)
			if e == errBusy && count > 5 {
				size = 5
				if !pause(ctx, 700*time.Millisecond) {
					return
				}
				continue
			}
			if e != nil {
				s.Message = fmt.Sprintf("第 %d 场起未读取成功。%s。可稍后重试或按 ID 补查", s.Read+1, e.Error())
				break
			}
			if len(batch) == 0 {
				s.Message = "已到大区可返回的最早记录"
				break
			}
			previous := len(s.seen)
			for _, m := range batch[:min(len(batch), count)] {
				s.Read++
				s.add(m, "sgp")
			}
			if previous == len(s.seen) && previous != 0 {
				s.Message = "大区返回了重复页，已停止回溯"
				break
			}
			if len(batch) < count {
				s.Message = "已到大区可返回的最早记录"
				break
			}
			if s.Read < s.Total && !pause(ctx, 220*time.Millisecond) {
				return
			}
		}
		if s.Message == "" {
			s.Message = "已查完所选场次"
		}
	}
	sort.SliceStable(s.Games, func(i, j int) bool { return s.Games[i].Time > s.Games[j].Time })
	s.Done = true
	s.progress(s.report)
}

// Send progress and a preview only. The regular import path persists the
// user's actual selection, rechecking duplicates against current data.
func (l *Ledger) backfill(w http.ResponseWriter, r *http.Request) {
	var p scanRequest
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&p) != nil || !p.valid() {
		http.Error(w, "Invalid range", 400)
		return
	}
	l.Lock()
	if l.scanning || l.stopping {
		l.Unlock()
		http.Error(w, "Busy", 409)
		return
	}
	l.scanning = true
	l.Unlock()
	defer func() { l.Lock(); l.scanning = false; l.Unlock() }()
	w.Header().Set("Content-Type", "application/x-ndjson")
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	progress := func(r report) {
		if json.NewEncoder(w).Encode(r) != nil {
			cancel()
			return
		}
		if f, ok := w.(http.Flusher); ok {
			f.Flush()
		}
	}
	progress(report{Message: "正在确认当前登录账号…"})
	c, e := discover()
	if e != nil {
		progress(report{Done: true, Message: e.Error()})
		return
	}
	var me identity
	if err := c.get("/lol-summoner/v1/current-summoner", &me); err != nil || me.PUUID == "" {
		progress(report{Done: true, Message: "请先登录游戏客户端并进入大厅"})
		return
	}
	l.newScanner(c, me, progress).scan(ctx, p)
}
