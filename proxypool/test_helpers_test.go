package proxypool

import "net/http"

// Assignment is the pool proxy an account is assigned to, if any.
func (m *Manager) Assignment(accountID string) (string, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.ensureLoadedLocked()
	id, ok := m.assign[accountID]
	return id, ok
}

// ReportSuccess marks proxy id healthy after a new connection through it.
func (m *Manager) ReportSuccess(id string) {
	m.reportSuccess(id, "")
}

func BoundConnect(base http.RoundTripper) http.RoundTripper {
	return BoundConnectReporting(base, "")
}

// Flush writes the state at once.
func (m *Manager) Flush() {
	m.mu.Lock()
	if m.timer != nil {
		m.timer.Stop()
		m.timer = nil
	}
	gen := m.gen
	m.mu.Unlock()
	m.flush(gen)
}
