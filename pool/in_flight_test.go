package pool

import (
	"slices"
	"sync"
	"testing"

	"kiro-proxy/config"
)

// startLeased picks an account for a new request and returns its ID and lease.
func startLeased(p *AccountPool, preferred string, excluded map[string]bool) (string, *Lease) {
	lease := p.NewLease()
	acc := p.GetPreferredForModelScoped(preferred, "", excluded, Scope{Lease: lease})
	if acc == nil {
		return "", lease
	}
	return acc.ID, lease
}

func TestLeastBusyPicksTheAccountWithFewestRequests(t *testing.T) {
	useRoutingMode(t, config.RoutingModeLeastBusy)
	p := newTestPool(config.Account{ID: "a"}, config.Account{ID: "b"}, config.Account{ID: "c"})
	var got []string
	leases := map[string]*Lease{}
	for range 3 {
		id, lease := startLeased(p, "", nil)
		got = append(got, id)
		leases[id] = lease
	}
	if !slices.Equal(got, []string{"a", "b", "c"}) {
		t.Fatalf("first picks = %v, want each account once", got)
	}
	leases["b"].Release()
	if id, _ := startLeased(p, "", nil); id != "b" {
		t.Fatalf("pick = %s, want the idle b", id)
	}
	//! With b excluded, a and c tie; the rotation continues after b.
	if id, _ := startLeased(p, "", map[string]bool{"b": true}); id != "c" {
		t.Fatalf("pick = %s, want c", id)
	}
}

func TestLeastBusyIdlePoolRotatesByWeight(t *testing.T) {
	useRoutingMode(t, config.RoutingModeLeastBusy)
	p := newTestPool(config.Account{ID: "a", Weight: 2}, config.Account{ID: "b", Weight: 1})
	counts := map[string]int{}
	for range 30 {
		id, lease := startLeased(p, "", nil)
		lease.Release()
		counts[id]++
	}
	if counts["a"] != 20 || counts["b"] != 10 {
		t.Fatalf("idle picks = %v, want the weighted share", counts)
	}
	//! Under load an account with weight 2 holds twice the requests.
	counts = map[string]int{}
	for range 9 {
		id, _ := startLeased(p, "", nil)
		counts[id]++
	}
	if counts["a"] != 6 || counts["b"] != 3 {
		t.Fatalf("running requests = %v, want 6 and 3", counts)
	}
}

func TestLeastBusyKeepsAffinity(t *testing.T) {
	useRoutingMode(t, config.RoutingModeLeastBusy)
	p := newTestPool(config.Account{ID: "a"}, config.Account{ID: "b"})
	for range 3 {
		if id, _ := startLeased(p, "a", nil); id != "a" {
			t.Fatalf("the conversation moved to %s", id)
		}
	}
	if id, _ := startLeased(p, "", nil); id != "b" {
		t.Fatalf("a new conversation went to %s, want the idle b", id)
	}
}

func TestLeastBusyForOneKeyOnly(t *testing.T) {
	useRoutingMode(t, config.RoutingModeWeighted)
	p := newTestPool(config.Account{ID: "a"}, config.Account{ID: "b"}, config.Account{ID: "c"})
	hold := p.NewLease()
	hold.Take("a")
	scope := Scope{Mode: config.RoutingModeLeastBusy, Allowed: map[string]bool{"a": true, "c": true}}
	if acc := p.GetNextForModelScoped("", nil, scope); acc == nil || acc.ID != "c" {
		t.Fatalf("pick = %v, want the key's idle account c", acc)
	}
}

func TestOtherModesIgnoreRequestsInFlight(t *testing.T) {
	useRoutingMode(t, config.RoutingModeWeighted)
	p := newTestPool(config.Account{ID: "a"}, config.Account{ID: "b"})
	hold := p.NewLease()
	hold.Take("a")
	if got := picks(p, 4, "", nil); !slices.Equal(got, []string{"a", "b", "a", "b"}) {
		t.Fatalf("weighted picks = %v; the mode promises each account its share", got)
	}
}

func TestLeaseCountsARequestOnceAndOnOneAccount(t *testing.T) {
	useRoutingMode(t, config.RoutingModeLeastBusy)
	p := newTestPool(config.Account{ID: "a"}, config.Account{ID: "b"})
	want := func(step string, a, b int) {
		t.Helper()
		if p.InFlight("a") != a || p.InFlight("b") != b {
			t.Fatalf("%s: a=%d b=%d, want %d and %d", step, p.InFlight("a"), p.InFlight("b"), a, b)
		}
	}
	lease := p.NewLease()
	scope := Scope{Lease: lease}
	p.GetPreferredForModelScoped("a", "", nil, scope)
	want("first pick", 1, 0)
	p.GetPreferredForModelScoped("a", "", nil, scope)
	want("next round on the same account", 1, 0)
	p.GetPreferredForModelScoped("a", "", map[string]bool{"a": true}, scope)
	want("failover", 0, 1)
	p.GetPreferredForModelScoped("a", "", map[string]bool{"a": true, "b": true}, scope)
	want("no account left", 0, 0)
	p.GetNextForModelScoped("", map[string]bool{"b": true}, scope)
	want("web search pick", 1, 0)
	lease.Release()
	lease.Release()
	want("released twice", 0, 0)
	p.GetPreferredForModelScoped("a", "", nil, scope)
	want("pick after the end", 0, 0)
	if len(p.inFlight) != 0 {
		t.Fatalf("counts left behind: %v", p.inFlight)
	}
}

func TestLeasesUnderConcurrentPicks(t *testing.T) {
	useRoutingMode(t, config.RoutingModeLeastBusy)
	p := newTestPool(config.Account{ID: "a"}, config.Account{ID: "b"}, config.Account{ID: "c"})
	var wg sync.WaitGroup
	for range 50 {
		wg.Go(func() {
			_, lease := startLeased(p, "", nil)
			defer lease.Release()
			p.GetNextForModelScoped("", nil, Scope{Lease: lease})
		})
	}
	wg.Wait()
	if len(p.inFlight) != 0 {
		t.Fatalf("counts left behind: %v", p.inFlight)
	}
}
