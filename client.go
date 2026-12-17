package main

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os/exec"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"
)

//go:embed riotgames.pem
var riotCA []byte

//go:embed src/champs.json
var champs []byte
var heroNames = map[string]string{}

func init() {
	var roster map[string]struct{ Key, Name, Title string }
	if err := json.Unmarshal(champs, &roster); err != nil {
		panic(err)
	}
	for id, c := range roster {
		for _, s := range []string{id, c.Name, c.Title, c.Key} {
			heroNames[strings.ToLower(s)] = id
		}
	}
}
func hero(s string) string {
	s = strings.TrimPrefix(strings.TrimPrefix(s, "game_character_displayname_"), "Jade_")
	if id := heroNames[strings.ToLower(s)]; id != "" {
		return id
	}
	return s
}
func transport() *http.Client {
	pool := x509.NewCertPool()
	if !pool.AppendCertsFromPEM(riotCA) {
		panic("invalid Riot certificate")
	}
	return &http.Client{
		Timeout:       5 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		Transport:     &http.Transport{TLSClientConfig: &tls.Config{RootCAs: pool, MinVersion: tls.VersionTLS12}, IdleConnTimeout: 30 * time.Second},
	}
}

var localHTTP = transport()

type endpoint struct {
	port    int
	session string
	http    *http.Client
}

func (c endpoint) get(path string, out any) error {
	req, err := http.NewRequest("GET", fmt.Sprintf("https://127.0.0.1:%d%s", c.port, path), nil)
	if err != nil {
		return err
	}
	if c.session != "" {
		req.SetBasicAuth("riot", c.session)
	}
	r, err := c.http.Do(req)
	if err != nil {
		return errors.New("客户端连接失败，请确认游戏已启动且证书有效")
	}
	defer r.Body.Close()
	if r.StatusCode != 200 {
		return fmt.Errorf("客户端返回 %d", r.StatusCode)
	}
	if err = json.NewDecoder(io.LimitReader(r.Body, 8<<20)).Decode(out); err != nil {
		return errors.New("客户端返回的战绩格式已变化")
	}
	return nil
}

// Standard local LCU session discovery. Only for the running League UI on
// this Windows desktop. No passwords, process dumps, remote hosts or logs.
func discover() (endpoint, error) {
	if runtime.GOOS != "windows" {
		return endpoint{}, errors.New("国服历史查询需要在 Windows 游戏电脑上运行")
	}
	const query = `$ErrorActionPreference='Stop'; $p=Get-CimInstance Win32_Process -Filter "Name='LeagueClientUx.exe'" | Where-Object { $_.SessionId -eq (Get-Process -Id $PID).SessionId } | Select-Object -First 1; if ($p) { if (!$p.CommandLine) { 'denied' } else { [regex]::Match($p.CommandLine,'--app-port=(\d+)').Groups[1].Value; [regex]::Match($p.CommandLine,'--remoting-auth-token=([\w-]+)').Groups[1].Value } }`
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "powershell.exe", "-NoProfile", "-NonInteractive", "-Command", query).Output()
	if err != nil {
		return endpoint{}, errors.New("Windows 暂时无法查询游戏客户端")
	}
	parts := strings.Fields(string(out))
	if len(parts) == 0 {
		return endpoint{}, errors.New("未发现客户端，请登录英雄联盟后重新查询")
	}
	if parts[0] == "denied" {
		return endpoint{}, errors.New("没有访问权限，请确保与游戏客户端使用相同的用户和权限运行")
	}
	if len(parts) != 2 {
		return endpoint{}, errors.New("无法连接客户端，请检查登录状态和运行权限")
	}
	port, e := strconv.Atoi(parts[0])
	if e != nil || port < 1024 || port > 65535 {
		return endpoint{}, errors.New("客户端端口无效")
	}
	return endpoint{port, parts[1], localHTTP}, nil
}

type identity struct{ GameName, TagLine, SummonerName, DisplayName, PUUID, RiotId, RiotIdGameName, RiotIdTagLine string }

func (p identity) name() string {
	if p.RiotId != "" {
		return p.RiotId
	}
	if p.GameName == "" {
		p.GameName = p.RiotIdGameName
		p.TagLine = p.RiotIdTagLine
	}
	if p.GameName != "" {
		if p.TagLine != "" {
			return p.GameName + "#" + p.TagLine
		}
		return p.GameName
	}
	if p.SummonerName != "" {
		return p.SummonerName
	}
	return p.DisplayName
}

// A missing post-game field and a reported zero carry different meanings.
type postGameStats struct {
	TotalDamageDealtToChampions, DamageSelfMitigated      *int
	TimeCCingOthers, DamageDealtToObjectives, VisionScore *int
	TotalHealsOnTeammates, TotalDamageShieldedOnTeammates *int
}

func (s postGameStats) metrics() map[string]int {
	result := map[string]int{}
	for k, v := range map[string]*int{
		"damage": s.TotalDamageDealtToChampions, "mitigation": s.DamageSelfMitigated,
		"control": s.TimeCCingOthers, "objectives": s.DamageDealtToObjectives,
		"vision": s.VisionScore, "healing": s.TotalHealsOnTeammates,
		"shielding": s.TotalDamageShieldedOnTeammates,
	} {
		if v != nil && *v >= 0 && *v <= 100000000 {
			result[k] = *v
		}
	}
	return result
}

type stats struct {
	postGameStats
	Kills, Deaths, Assists    int
	Win                       bool
	GameEndedInEarlySurrender bool
}
type match struct {
	GameID, GameCreation                            int64
	GameDuration, MapID, QueueID                    int
	GameType, GameMode, PlatformID, EndOfGameResult string
	ParticipantIdentities                           []matchIdentity
	Participants                                    []matchPlayer
}
type matchIdentity struct {
	ParticipantID int
	Player        identity
}
type matchPlayer struct {
	ParticipantID, ChampionID, TeamID int
	Stats                             stats
}

func (m match) includes(me identity) bool {
	for _, p := range m.ParticipantIdentities {
		if p.Player.PUUID != "" {
			if me.PUUID == p.Player.PUUID {
				return true
			}
		} else if me.name() != "" && me.name() == p.Player.name() {
			return true
		}
	}
	return false
}
func mode(m string, mapID, q int) string {
	m = strings.ToUpper(m)
	switch {
	case q == 3220:
		return "aram"
	case m == "KIWI" || strings.Contains(m, "MAYHEM") || q == 3270 || q == 2400:
		return "hex"
	case m == "ARAM" || mapID == 12 && m == "":
		return "aram"
	case (m == "CLASSIC" && (mapID == 11 || mapID == 0)) || mapID == 11 && m == "":
		return "rift"
	}
	return ""
}
func (m match) custom() bool {
	// Absent gameType and queueId must not turn an unknown game into a custom.
	custom := m.GameType == "CUSTOM_GAME" || m.GameType == "" && m.QueueID == 3270
	return custom && m.GameID > 0 && trackedMode(mode(m.GameMode, m.MapID, m.QueueID)) && !strings.HasPrefix(m.EndOfGameResult, "Abort")
}
func (m match) id() string { return fmt.Sprintf("%s-%d", m.PlatformID, m.GameID) }
func (m match) game() (Game, bool) {
	size := len(m.Participants) / 2
	if !m.custom() || !balanced(len(m.Participants), size) || len(m.ParticipantIdentities) != len(m.Participants) || m.GameDuration < 1 {
		return Game{}, false
	}
	g := Game{BlueSize: size, ID: m.id(), Time: m.GameCreation, Duration: m.GameDuration, Source: "lcu", Mode: mode(m.GameMode, m.MapID, m.QueueID)}
	names := map[int]string{}
	for _, x := range m.ParticipantIdentities {
		names[x.ParticipantID] = x.Player.name()
	}
	wins := 0
	for team := 1; team <= 2; team++ {
		for _, p := range m.Participants {
			if p.TeamID != team*100 {
				continue
			}
			if p.Stats.GameEndedInEarlySurrender {
				return Game{}, false
			}
			if p.Stats.Win {
				if g.Winner != 0 && g.Winner != team {
					return Game{}, false
				}
				wins++
				g.Winner = team
			}
			id := p.ChampionID
			if id >= 60000 {
				id -= 60000
			}
			g.Players = append(g.Players, Player{Name: names[p.ParticipantID], Hero: hero(strconv.Itoa(id)), K: p.Stats.Kills, D: p.Stats.Deaths, A: p.Stats.Assists, Metrics: p.Stats.metrics()})
		}
		if len(g.Players) != team*size {
			return Game{}, false
		}
	}
	return g, wins == size && g.valid()
}

type reader interface{ get(string, any) error }

func loadHistory(c reader, l *Ledger) string {
	var me identity
	_ = c.get("/lol-summoner/v1/current-summoner", &me)
	l.Lock()
	l.Account = me.name()
	known := map[string]bool{}
	for id := range l.excluded {
		known[id] = true
	}
	for _, g := range l.games {
		if trackedMode(g.Mode) && g.historical() && !g.Pending && g.hasMetrics() {
			known[g.ID] = true
		}
	}
	l.Unlock()
	var page struct{ Games struct{ Games []match } }
	var err error
	for _, who := range []string{"current-summoner", me.PUUID} {
		if !regexp.MustCompile("^[a-zA-Z0-9_-]+$").MatchString(who) {
			continue
		}
		err = c.get("/lol-match-history/v1/products/lol/"+who+"/matches?begIndex=0&endIndex=19", &page)
		if err == nil && len(page.Games.Games) > 0 {
			break
		}
	}
	if err != nil {
		return err.Error() + "，请在生涯页可查看战绩后重试"
	}
	count, failed, skipped := 0, 0, 0
	for _, m := range page.Games.Games {
		if !m.custom() || known[m.id()] {
			continue
		}
		// A career-list summary may contain only the logged-in player. Fetch
		// details when it cannot describe a whole match.
		if _, complete := m.game(); !complete {
			var d match
			time.Sleep(180 * time.Millisecond)
			if e := c.get(fmt.Sprintf("/lol-match-history/v1/games/%d", m.GameID), &d); e != nil || d.GameID != m.GameID {
				failed++
				continue
			}
			if d.PlatformID == "" {
				d.PlatformID = m.PlatformID
			}
			m = d
		}
		g, ok := m.game()
		if !ok {
			skipped++
			continue
		}
		n, e := l.add([]Game{g})
		if e != nil {
			return "保存战绩失败"
		}
		count += n
	}
	msg := fmt.Sprintf("已查最近 %d 局，更新 %d 局人数相等的内战", len(page.Games.Games), count)
	if skipped > 0 {
		msg += fmt.Sprintf("，跳过 %d 局人数不等或数据不全的对局", skipped)
	}
	if failed > 0 {
		msg += fmt.Sprintf("，%d 局详情读取失败，可重试", failed)
	}
	return msg
}
func lookupGame(c reader, l *Ledger, id string) string {
	if !regexp.MustCompile("^[0-9]{1,18}$").MatchString(id) {
		return "请输入纯数字对局 ID"
	}
	var m match
	err := c.get("/lol-match-history/v1/games/"+id, &m)
	if err != nil || strconv.FormatInt(m.GameID, 10) != id {
		return "未能读取该场战绩，请确认对局 ID 和登录大区"
	}
	// Restrict single-game lookup to matches played by this account.
	var me identity
	if c.get("/lol-summoner/v1/current-summoner", &me) != nil {
		return "无法确认登录账号，请稍后重试"
	}
	if !m.includes(me) {
		return "仅可补查当前账号参与的内战"
	}
	g, ok := m.game()
	if !ok {
		return "仅纳入数据完整、双方人数相等的自定义峡谷或海克斯大乱斗"
	}
	n, err := l.add([]Game{g})
	if err != nil {
		return "保存失败，请重试"
	}
	if n == 0 {
		return "这场对局已在看板中"
	}
	return "已更新 1 局内战"
}
func (l *Ledger) syncHistory() { l.query("") }
func (l *Ledger) query(id string) {
	l.Lock()
	if l.Busy || l.stopping {
		l.Unlock()
		return
	}
	l.Busy = true
	l.History = "正在查询客户端战绩…"
	l.Account = ""
	l.Unlock()
	go func() {
		c, err := discover()
		var msg string
		if err != nil {
			msg = err.Error()
		} else {
			if id != "" {
				msg = lookupGame(c, l, id)
			} else {
				msg = loadHistory(c, l)
			}
		}
		l.Lock()
		l.History = msg
		l.Busy = false
		l.Unlock()
	}()
}
