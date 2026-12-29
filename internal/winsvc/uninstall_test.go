package winsvc

import (
	"testing"
	"time"
)

func TestUninstallRequested(t *testing.T) {
	now := time.Now()
	installed := now.Add(-time.Hour)
	req := func(typ, target string, at time.Time) map[string]any {
		return map[string]any{"type": typ, "targets": []string{target}, "requestedAt": at.UnixMilli()}
	}
	for _, c := range []struct {
		name      string
		d         map[string]any
		installed time.Time
		want      bool
	}{
		{"fresh request", req("uninstall", "PC", now), installed, true},
		{"nothing asked", nil, installed, false},
		{"another device", req("uninstall", "OTHER", now), installed, false},
		{"not an uninstall", req("app", "PC", now), installed, false},
		{"stale", req("uninstall", "PC", now.Add(-20*time.Minute)), installed, false},
		{"from the future", req("uninstall", "PC", now.Add(20*time.Minute)), installed, false},
		{"reinstalled since", req("uninstall", "PC", now.Add(-5*time.Minute)), now.Add(-time.Minute), false},
		{"no time", map[string]any{"type": "uninstall", "targets": []string{"PC"}}, installed, false},
		{"no target", map[string]any{"type": "uninstall", "requestedAt": now.UnixMilli()}, installed, false},
	} {
		if got := uninstallRequested(c.d, "PC", now, c.installed); got != c.want {
			t.Errorf("%s: got %v, want %v", c.name, got, c.want)
		}
	}
}
