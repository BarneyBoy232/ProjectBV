// Package lock reads the dashboard's per-device Lock switch.
//
// The database rules already refuse most writes aimed at a locked device, but
// they cannot cover everything: a deployment to "every device" names no device,
// and the Agent API signs its own commands. So the device checks for itself, and
// a locked one ignores every deployment, update, command and uninstall. It keeps
// checking in, so it stays visible.
package lock

import (
	"context"

	"projectbv/internal/firestore"
)

// Locked reports whether this device is locked. Callers must treat an error as
// locked: "could not tell" is not permission.
func Locked(ctx context.Context, fs *firestore.Client, deviceID string) (bool, error) {
	d, err := fs.Get(ctx, "from_projectbv/fleet/locks/"+deviceID)
	if err != nil {
		return true, err
	}
	on, _ := d["locked"].(bool)
	return on, nil
}
