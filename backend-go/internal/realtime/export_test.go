package realtime

import "github.com/google/uuid"

// holdPresenceStripe locks the presence stripe of id, so presence writes for
// every user on that stripe block until release is called.
func holdPresenceStripe(h *Hub, id uuid.UUID) (release func()) {
	m := &h.presMu[id[15]&15]
	m.Lock()
	return m.Unlock
}

// HoldPresenceStripe is the exported alias used by the external test package.
func HoldPresenceStripe(h *Hub, id uuid.UUID) (release func()) { return holdPresenceStripe(h, id) }
