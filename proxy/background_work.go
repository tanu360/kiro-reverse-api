package proxy

import "sync"

// backgroundWorkRunning counts the work requests started with goBackground that has not
// finished: the model list fetched after an account is added, enabled or imported, the check
// after a re-login, and a link change made through the link. That work uses the package's
// shared Kiro clients, config and event broadcaster, so tests wait for it
// (waitForBackgroundWork) before they put those back and remove the data folder.
//
// A counter under a lock, as the pool's cooldown saves use, not a sync.WaitGroup: a request
// may start new work while a wait is in progress, which a WaitGroup does not allow.
var (
	backgroundWorkMu      sync.Mutex
	backgroundWorkIdle    = sync.NewCond(&backgroundWorkMu)
	backgroundWorkRunning int
)

// goBackground runs fn on its own goroutine without making the caller wait for it.
func goBackground(fn func()) {
	backgroundWorkMu.Lock()
	backgroundWorkRunning++
	backgroundWorkMu.Unlock()
	go func() {
		defer func() {
			backgroundWorkMu.Lock()
			backgroundWorkRunning--
			if backgroundWorkRunning == 0 {
				backgroundWorkIdle.Broadcast()
			}
			backgroundWorkMu.Unlock()
		}()
		fn()
	}()
}

// waitForBackgroundWork returns once all the work goBackground started has finished.
func waitForBackgroundWork() {
	backgroundWorkMu.Lock()
	defer backgroundWorkMu.Unlock()
	for backgroundWorkRunning > 0 {
		backgroundWorkIdle.Wait()
	}
}
