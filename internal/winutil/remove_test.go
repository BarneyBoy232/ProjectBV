package winutil

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

// The uninstaller runs from inside the folder it is deleting, with its log open.
func TestRemoveDirsAfterExit(t *testing.T) {
	if dir := os.Getenv("REMOVE_DIRS_TEST"); dir != "" {
		if _, err := os.Create(filepath.Join(dir, "open.log")); err != nil {
			os.Exit(3)
		}
		if err := RemoveDirsAfterExit(dir, filepath.Join(dir, "never existed")); err != nil {
			os.Exit(4)
		}
		os.Exit(0)
	}
	dir := filepath.Join(t.TempDir(), "Program Files", "projectBV")
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	self, _ := os.Executable()
	exe := filepath.Join(dir, "projectBV.exe")
	if err := CopyFile(self, exe); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(exe, "-test.run=TestRemoveDirsAfterExit")
	cmd.Env = append(os.Environ(), "REMOVE_DIRS_TEST="+dir)
	if err := cmd.Run(); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 20; i++ {
		if _, err := os.Stat(dir); os.IsNotExist(err) {
			return
		}
		time.Sleep(time.Second)
	}
	t.Fatal("folder is still there")
}
