package proxy

import (
	"path/filepath"
	"testing"

	accountpool "kiro-proxy/pool"
)

// tempDataDir returns the test's temp folder for kiro.db. Before the folder
// is removed, its cleanup waits for the work the test started in the
// background: the account work of its admin requests (backgroundAccountWork),
// then the cooldown saves its account failures started. Account work still
// running would call the next test's fake Kiro, which counts or fails the
// call. A save still running would write kiro.db-journal into the folder
// while it is being deleted, and the test would fail with "directory not
// empty".
func tempDataDir(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	//! t.TempDir registers its removal on the first call, so this cleanup always runs before it.
	t.Cleanup(func() {
		//! Account work first: a failure in it can start a cooldown save.
		backgroundAccountWork.Wait()
		accountpool.WaitForBackgroundSaves()
	})
	return dir
}

// tempDBPath returns a kiro.db path in tempDataDir.
func tempDBPath(t *testing.T) string {
	t.Helper()
	return filepath.Join(tempDataDir(t), "kiro.db")
}
