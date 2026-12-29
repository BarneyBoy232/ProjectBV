package winsvc

import (
	"context"
	"os"
	"os/exec"
	"syscall"
	"time"

	"projectbv/internal/config"
	"projectbv/internal/firestore"
	"projectbv/internal/lock"

	"golang.org/x/sys/windows"
)

// uninstallMaxAge is how long a request to uninstall stays live. The button is
// only offered for a device that is online, which acts within a minute, so an old
// request is one to ignore rather than a surprise waiting for a PC that comes
// back months later.
const uninstallMaxAge = 15 * time.Minute

// uninstallDoc sits in the manifest collection because only a signed-in operator
// can write there. Agents before 1.4.0 skip it: it has no URL to install from.
func uninstallDoc(id string) string {
	return "from_projectbv/fleet/manifest/projectBV-uninstall--" + id
}

// uninstallRequested decides whether a request document applies to this install.
// installedAt is when this agent's binary was put here: a request older than that
// was meant for the previous install, and must not remove a PC that has just been
// set up again from the USB.
func uninstallRequested(d map[string]any, id string, now, installedAt time.Time) bool {
	if t, _ := d["type"].(string); t != "uninstall" {
		return false
	}
	targets, _ := d["targets"].([]string)
	if len(targets) != 1 || targets[0] != id {
		return false
	}
	ms, ok := d["requestedAt"].(int64)
	if !ok {
		return false
	}
	at := time.UnixMilli(ms)
	age := now.Sub(at)
	return age < uninstallMaxAge && age > -uninstallMaxAge && at.After(installedAt)
}

// uninstallLoop watches for the dashboard's Uninstall button.
func (p *program) uninstallLoop(ctx context.Context, fs *firestore.Client) {
	exe, err := os.Executable()
	if err != nil {
		return
	}
	info, err := os.Stat(exe)
	if err != nil {
		p.logger.Printf("uninstall: cannot tell when this agent was installed, so remote uninstall is off: %v", err)
		return
	}
	id := deviceID()
	t := time.NewTicker(60 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		d, err := fs.Get(ctx, uninstallDoc(id))
		if err != nil || !uninstallRequested(d, id, time.Now(), info.ModTime()) {
			continue
		}
		if locked, err := lock.Locked(ctx, fs, id); locked {
			p.logger.Printf("uninstall: refused, this device is locked (%v)", err)
			continue
		}
		if config.DryRun() {
			p.logger.Printf("uninstall: DRY RUN, not uninstalling")
			continue
		}
		p.logger.Printf("uninstall: requested from the dashboard")
		p.uninstalling.Store(true)
		p.checkIn(ctx, fs)

		// Detached, because the first thing it does is stop this service.
		cmd := exec.Command(exe, "--uninstall")
		cmd.Dir = os.Getenv("SystemRoot")
		cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.DETACHED_PROCESS | windows.CREATE_NEW_PROCESS_GROUP}
		if err := cmd.Start(); err != nil {
			p.logger.Printf("uninstall: could not start: %v", err)
			p.uninstalling.Store(false)
			continue
		}
		_ = cmd.Process.Release()
		return
	}
}
