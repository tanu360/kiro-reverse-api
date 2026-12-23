package proxy

import (
	"strconv"
	"sync"
	"sync/atomic"

	"kiro-proxy/config"
	"kiro-proxy/pool"
)

// Admin events. Each one tells open admin pages which data to refetch; the
// payload names the changed row, or "*" for many.
const (
	eventAccountsChanged = "accounts_changed"
	eventAPIKeysChanged  = "api_keys_changed"
	eventSettingsChanged = "settings_changed"
	eventStatsReset      = "stats_reset"
	eventBackupCreated   = "backup_created"
	eventBackupRestored  = "backup_restored"
	eventBackupDeleted   = "backup_deleted"
	// eventAccountHeal reports self-heal: "healed:<accounts>", "halted:<rounds>",
	// "recovered" after a success, "resumed" by an admin.
	eventAccountHeal = "account_heal"
	// eventUpdateChanged says the self-update's status changed (update_api.go).
	eventUpdateChanged = "update_changed"
)

func init() {
	//! Every account row write goes through config, including background bans and
	//! usage refreshes, so its hook is where no change can be missed. Per-request
	//! counters are the exception: they would fire on every request.
	config.SetAccountsChangedHook(func(id string) {
		publishEvent(eventAccountsChanged, id)
	})
	//! Cooldowns and a credit limit just reached live only in the pool, yet they change what /status counts as available.
	pool.SetCooldownChangedHook(func(id string) {
		publishEvent(eventAccountsChanged, id)
	})
}

type Event struct {
	Type    string `json:"type"`
	Payload string `json:"payload,omitempty"`
}

type broadcaster struct {
	mu          sync.RWMutex
	subscribers map[uint64]chan Event
	nextID      uint64
}

var (
	defaultBroadcaster *broadcaster
	broadcasterOnce    sync.Once
)

func getBroadcaster() *broadcaster {
	broadcasterOnce.Do(func() {
		defaultBroadcaster = &broadcaster{
			subscribers: make(map[uint64]chan Event),
		}
	})
	return defaultBroadcaster
}

func (b *broadcaster) Subscribe() (uint64, chan Event) {
	id := atomic.AddUint64(&b.nextID, 1)
	ch := make(chan Event, 16)
	b.mu.Lock()
	b.subscribers[id] = ch
	b.mu.Unlock()
	return id, ch
}

func (b *broadcaster) Unsubscribe(id uint64) {
	b.mu.Lock()
	if ch, ok := b.subscribers[id]; ok {
		delete(b.subscribers, id)
		close(ch)
	}
	b.mu.Unlock()
}

func (b *broadcaster) Publish(evt Event) {
	b.mu.RLock()
	defer b.mu.RUnlock()
	for _, ch := range b.subscribers {
		select {
		case ch <- evt:
		default:

		}
	}
}

// closeAll ends every subscription, which ends each open /events stream. A server shutting
// down for a restart waits for open requests to finish, and an event stream never does.
func (b *broadcaster) closeAll() {
	b.mu.Lock()
	for id, ch := range b.subscribers {
		delete(b.subscribers, id)
		close(ch)
	}
	b.mu.Unlock()
}

// publishObserveTick says observe data changed; the payload is the store's
// change counter, so a client can tell a new tick from a repeat.
func publishObserveTick(seq uint64) {
	getBroadcaster().Publish(Event{Type: "observe_tick", Payload: strconv.FormatUint(seq, 10)})
}

func publishEvent(eventType, payload string) {
	getBroadcaster().Publish(Event{Type: eventType, Payload: payload})
}
