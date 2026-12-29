package winutil

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/windows"
)

// RemoveRemoteAgent takes BVRemoteAgent (remote control, task manager, logger) off
// this machine. It is a separate per-user app, so without this a PC that had been
// "uninstalled" could still be controlled.
func RemoveRemoteAgent() {
	const app = "BVRemoteAgent"
	kill := func() { _ = exec.Command("taskkill", "/F", "/T", "/IM", app+".exe").Run() }

	var dirs []string
	if InServiceSession() {
		// SYSTEM can clear it for everyone who has it, signed in or not.
		dirs, _ = filepath.Glob(filepath.Join(os.Getenv("SystemDrive")+`\`, "Users", "*", "AppData", "Local", "Programs", app))
	} else if base := os.Getenv("LOCALAPPDATA"); base != "" {
		dirs = []string{filepath.Join(base, "Programs", app)}
	}

	kill()
	// Its own uninstaller also clears the shortcuts and the Installed Apps entry,
	// but has to run as the person it was installed for.
	for _, dir := range dirs {
		un := filepath.Join(dir, "Uninstall "+app+".exe")
		if _, err := os.Stat(un); err != nil {
			continue
		}
		args := []string{"/currentuser", "/S"}
		if InServiceSession() {
			profile, err := ActiveUserProfileDir()
			if err != nil || !strings.HasPrefix(strings.ToLower(dir), strings.ToLower(profile)+`\`) {
				continue
			}
			_ = RunInActiveSession(un, args, time.Minute)
		} else {
			_ = exec.Command(un, args...).Run()
		}
		// It hands over to a copy of itself and returns early.
		for i := 0; i < 20; i++ {
			if _, err := os.Stat(filepath.Join(dir, app+".exe")); err != nil {
				break
			}
			time.Sleep(time.Second)
		}
	}
	kill()
	for _, dir := range dirs {
		_ = os.RemoveAll(dir)
	}
}

// KillOtherAgents ends every other projectBV.exe, such as a per-user agent, which
// has no service to stop and would otherwise keep running until sign-out.
func KillOtherAgents() {
	_ = exec.Command("taskkill", "/F", "/IM", "projectBV.exe", "/FI", fmt.Sprintf("PID ne %d", os.Getpid())).Run()
}

// RemoveDirsAfterExit deletes folders a few seconds from now, once this process is
// gone. A running exe cannot delete itself, or a log it still has open.
func RemoveDirsAfterExit(dirs ...string) error {
	line := `cmd.exe /d /c "ping -n 6 127.0.0.1 >nul`
	for _, d := range dirs {
		line += fmt.Sprintf(` & rmdir /s /q "%s"`, d)
	}
	line += `"`
	cmd := exec.Command(filepath.Join(os.Getenv("SystemRoot"), "System32", "cmd.exe"))
	cmd.Dir = os.Getenv("SystemRoot")
	cmd.SysProcAttr = &syscall.SysProcAttr{CmdLine: line, CreationFlags: windows.CREATE_NO_WINDOW | windows.CREATE_NEW_PROCESS_GROUP}
	if err := cmd.Start(); err != nil {
		return err
	}
	return cmd.Process.Release()
}
