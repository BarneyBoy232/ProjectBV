package agentapi

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"projectbv/internal/firestore"
)

type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// A correctly signed command must still be ignored by a locked device.
func TestLockedDeviceIgnoresSignedCommand(t *testing.T) {
	old := token
	token = "test"
	defer func() { token = old }()
	for _, locked := range []bool{false, true} {
		var ready atomic.Bool
		var results atomic.Int32
		ts := nowMillis() + 1000
		cmd := fmt.Sprintf(`{"fields":{"id":{"stringValue":"c1"},"cmd":{"stringValue":"info"},"ts":{"integerValue":"%d"},"args":{"mapValue":{"fields":{}}},"sig":{"stringValue":"%s"}}}`, ts, sign("c1", "info", ts, map[string]any{}))
		hc := &http.Client{Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
			status, body := 200, "{}"
			switch p := r.URL.Path; {
			case strings.Contains(p, "/agentapi/results/"):
				results.Add(1)
			case strings.Contains(p, "/agentapi/enabled/"):
				body = `{"fields":{"enabled":{"booleanValue":true}}}`
			case strings.Contains(p, "/fleet/locks/"):
				body = fmt.Sprintf(`{"fields":{"locked":{"booleanValue":%v}}}`, locked)
			case strings.Contains(p, "/agentapi/commands/"):
				if ready.Swap(true) {
					body = cmd
				} else {
					status = 404
				}
			}
			return &http.Response{StatusCode: status, Body: io.NopCloser(bytes.NewBufferString(body)), Header: http.Header{}}, nil
		})}
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		Run(ctx, firestore.New("p", "k", hc), hc, "PC", "PC", log.New(io.Discard, "", 0))
		cancel()
		if ran := results.Load() > 0; ran == locked {
			t.Fatalf("locked=%v but command ran=%v", locked, ran)
		}
	}
}
