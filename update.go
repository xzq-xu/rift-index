package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"
)

type updateStatus struct {
	Current  string `json:"current"`
	Latest   string `json:"latest,omitempty"`
	Auto     bool   `json:"auto"`
	Phase    string `json:"phase"`
	Message  string `json:"message"`
	Progress int    `json:"progress,omitempty"`
}
type updateSettings struct {
	Disabled bool   `json:"disabled"`
	Failed   string `json:"failed,omitempty"`
}

type updater struct {
	mu          sync.Mutex
	state       updateStatus
	settings    updateSettings
	config, exe string
	source      updateSource
	cancel      context.CancelFunc
	install     chan *stagedUpdate
}

func newUpdater(dir, exe, current string) *updater {
	u := &updater{config: filepath.Join(dir, "updates.json"), exe: exe, source: githubSource(), install: make(chan *stagedUpdate)}
	var note string
	raw, err := os.ReadFile(u.config)
	if !os.IsNotExist(err) && (err != nil || json.Unmarshal(raw, &u.settings) != nil) {
		u.settings.Disabled = true
		note = "无法读取更新设置，已暂停自动更新"
	}
	u.state = updateStatus{Current: current, Auto: !u.settings.Disabled, Phase: "idle", Message: note}
	return u
}

func (u *updater) persist(settings updateSettings) error {
	raw, err := json.Marshal(settings)
	if err == nil {
		err = os.WriteFile(u.config+".tmp", raw, 0600)
	}
	if err == nil {
		err = os.Rename(u.config+".tmp", u.config)
	}
	if err == nil {
		u.settings = settings
		u.state.Auto = !settings.Disabled
	}
	return err
}
func (u *updater) afterRestart(rollback bool, tag string) {
	if rollback {
		u.settings.Failed = tag
		u.state.Phase = "error"
		u.state.Message = tag + " 安装或启动失败，已恢复旧版。可手动重试"
	} else {
		u.settings.Failed = ""
		u.state.Phase = "updated"
		u.state.Message = "已自动更新至 " + u.state.Current
	}
	if u.persist(u.settings) != nil {
		u.state.Message += "（无法保存更新设置）"
	}
}

func (u *updater) status() *updateStatus {
	if u == nil {
		return nil
	}
	u.mu.Lock()
	defer u.mu.Unlock()
	s := u.state
	return &s
}

// All callers, including the local UI, use the same fixed signed source.
func (l *Ledger) updateAction(action string) int {
	u := l.updates
	if u == nil {
		return 404
	}
	u.mu.Lock()
	defer u.mu.Unlock()
	if u.state.Phase == "installing" {
		return 409
	}
	switch action {
	case "enable", "disable":
		settings := u.settings
		settings.Disabled = action == "disable"
		if err := u.persist(settings); err != nil {
			return 500
		}
		if settings.Disabled {
			if u.cancel != nil {
				u.cancel()
				u.cancel = nil
			}
			u.state.Phase = "idle"
			u.state.Message = "自动更新已关闭"
			return 200
		}
	case "timer":
		if !u.state.Auto {
			return 200
		}
	case "check":
	default:
		return 400
	}
	if u.cancel != nil {
		return 200
	}
	ctx, cancel := context.WithCancel(context.Background())
	u.cancel = cancel
	u.state.Phase = "checking"
	u.state.Latest = ""
	u.state.Progress = 0
	u.state.Message = "正在检查 GitHub 最新正式版…"
	go l.fetchUpdate(ctx, action == "check", u.state.Current, u.settings.Failed)
	return 200
}

func (l *Ledger) updateRequest(w http.ResponseWriter, r *http.Request) {
	var body struct{ Action string }
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&body) != nil || body.Action == "timer" {
		http.Error(w, "Invalid update action", 400)
		return
	}
	if status := l.updateAction(body.Action); status != 200 {
		http.Error(w, "Update not available", status)
		return
	}
	json.NewEncoder(w).Encode(l.updates.status())
}

func (l *Ledger) scheduleUpdates(restarted bool) {
	if !restarted {
		l.updateAction("timer")
	} else {
		time.AfterFunc(time.Minute, func() {
			u := l.updates
			u.mu.Lock()
			defer u.mu.Unlock()
			if u.state.Phase == "updated" {
				u.state.Phase = "current"
			}
		})
	}
	ticker := time.NewTicker(6 * time.Hour)
	defer ticker.Stop()
	for range ticker.C {
		l.updateAction("timer")
	}
}

func (l *Ledger) updateIdle(now time.Time) bool {
	// Caller holds the ledger lock. Hold through the post-game sync and
	// while a user is reviewing an import preview or editing a record.
	return !l.stopping && l.Opening == nil && !l.Busy && !l.scanning && !now.Before(l.updateAfter)
}

func (l *Ledger) fetchUpdate(ctx context.Context, manual bool, current, failed string) {
	u := l.updates
	report := func(phase, latest, note string, progress int) {
		u.mu.Lock()
		defer u.mu.Unlock()
		if ctx.Err() != nil {
			return
		}
		u.state.Phase = phase
		u.state.Message = note
		u.state.Latest = latest
		u.state.Progress = progress
	}
	defer func() {
		u.mu.Lock()
		defer u.mu.Unlock()
		if ctx.Err() == nil {
			u.cancel()
			u.cancel = nil
		}
	}()
	rel, err := u.source.latest(ctx)
	if err != nil {
		report("error", "", err.Error(), 0)
		return
	}
	tag := rel.Tag
	if !newer(tag, current) {
		report("current", tag, "已是最新正式版", 0)
		return
	}
	if !manual && tag == failed {
		report("error", tag, tag+" 上次更新失败，已暂停此版本。可手动重试", 0)
		return
	}
	progress := func(n int) { report("downloading", tag, "正在下载并验证 "+tag, n) }
	progress(0)
	data, err := u.source.download(ctx, rel, current, progress)
	if err != nil {
		report("error", tag, err.Error(), 0)
		return
	}
	report("waiting", tag, "已验证 "+tag+"，对局、同步和弹窗结束后将自动重启", 100)
	// Give the page time to display the change, and the live monitor time
	// to recognize a game already in progress at application startup.
	t := time.NewTimer(12 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		t.Reset(3 * time.Second)
		l.Lock()
		idle := l.updateIdle(time.Now())
		l.Unlock()
		if !idle {
			continue
		}
		stage, e := stageUpdate(u.exe, current, tag, data)
		if e != nil {
			fmt.Fprintln(os.Stderr, "Cannot prepare update:", e)
			report("error", tag, "无法准备更新，请保留 RiftIndex.exe 原名并解压到可写文件夹", 0)
			return
		}
		// Close the gap between game-monitor polls when a match has just started.
		live := endpoint{2999, "", localHTTP}
		var game snapshot
		if live.get("/liveclientdata/allgamedata", &game) == nil {
			l.holdUpdates(time.Now().Add(50 * time.Second))
		}
		// Recheck after the new process is ready. A game or scan may
		// have started while an antivirus product inspected the file.
		l.Lock()
		u.mu.Lock()
		ok := ctx.Err() == nil && l.updateIdle(time.Now())
		if ok {
			l.stopping = true
			u.state.Phase = "installing"
			u.state.Message = "正在切换到 " + tag + "，看板将自动刷新"
		}
		u.mu.Unlock()
		l.Unlock()
		if !ok {
			stage.cancel()
			continue
		}
		u.install <- stage
		return
	}
}
