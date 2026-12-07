package proxy

import (
	"path/filepath"
	"testing"

	"kiro-proxy/db"
	accountpool "kiro-proxy/pool"
)

// tempDataDir returns the test's temp folder for kiro.db. Before the folder
// is removed, its cleanup waits for the work the test left running in the
// background (waitForTestBackground). A save still running would write
// kiro.db-journal into the folder while it is being deleted, and the test
// would fail with "directory not empty".
func tempDataDir(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	//! t.TempDir registers its removal on the first call, so this cleanup always runs before it.
	t.Cleanup(waitForTestBackground)
	return dir
}

// tempDBPath returns a kiro.db path in tempDataDir.
func tempDBPath(t *testing.T) string {
	t.Helper()
	return filepath.Join(tempDataDir(t), "kiro.db")
}

// closeDBOnCleanup closes the database when the test ends, once the work the test left
// running in the background has stopped using it.
func closeDBOnCleanup(t *testing.T) {
	t.Helper()
	t.Cleanup(func() {
		waitForTestBackground()
		_ = db.Close()
	})
}

// waitForTestBackground returns once the work a test's requests started in the background
// has finished: the request work (goBackground), then the cooldown saves its account
// failures started. Work still running would call the next test's fake Kiro, which counts or
// fails the call, and write to a database that is closed or gone.
func waitForTestBackground() {
	//! Request work first: a failure in it can start a cooldown save.
	waitForBackgroundWork()
	accountpool.WaitForBackgroundSaves()
}
