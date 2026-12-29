package updater

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"projectbv/internal/firestore"
)

type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// A deployment to every device must not land on a locked one, nor on one whose
// lock cannot be read.
func TestLockedDeviceInstallsNothing(t *testing.T) {
	// checkOnce leaves its "reached the fleet" mark beside the test binary.
	exe, _ := os.Executable()
	defer os.Remove(FleetReachedPath(exe))
	for _, c := range []struct {
		name, lock string
		status     int
		want       bool
	}{
		{"never locked", `{}`, 404, true},
		{"unlocked", `{"fields":{"locked":{"booleanValue":false}}}`, 200, true},
		{"locked", `{"fields":{"locked":{"booleanValue":true}}}`, 200, false},
		{"lock unreadable", `{}`, 500, false},
	} {
		t.Run(c.name, func(t *testing.T) {
			dir := t.TempDir()
			t.Setenv("PROJECTBV_DATA_DIR", dir)
			dest := filepath.Join(dir, "out.txt")
			manifest := `{"documents":[{"name":"a","fields":{"name":{"stringValue":"f"},"version":{"stringValue":"1"},"type":{"stringValue":"file"},"url":{"stringValue":"https://dl/f.txt"},"sha256":{"stringValue":"2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"},"dest":{"stringValue":"` + strings.ReplaceAll(dest, `\`, `\\`) + `"}}}]}`
			hc := &http.Client{Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
				status, body := 200, "hello"
				switch {
				case strings.HasSuffix(r.URL.Path, "/fleet/manifest"):
					body = manifest
				case strings.HasSuffix(r.URL.Path, "/fleet/locks/PC"):
					status, body = c.status, c.lock
				}
				return &http.Response{StatusCode: status, Body: io.NopCloser(bytes.NewBufferString(body)), Header: http.Header{}}, nil
			})}
			checkOnce(context.Background(), firestore.New("p", "k", hc), hc, "PC", testLogger(t))
			_, err := os.Stat(dest)
			if got := err == nil; got != c.want {
				t.Fatalf("installed=%v, want %v", got, c.want)
			}
		})
	}
}
