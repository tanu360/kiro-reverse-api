package pool

import (
	"time"

	"kiro-proxy/config"
)

// Lease counts one client request on the account it is running on, for least-busy routing and
// the metrics. A request holds one lease from its first pick to its end: each pick moves the
// lease to the new account, so failover, retries and web-search rounds never count twice.
// The one Release at the request's end gives it back however the request ended.
//
// The pool's lock guards it. A nil Lease counts nothing.
type Lease struct {
	pool *AccountPool
	// id is the account counted now, "" for none.
	id string
	// released is final: a pick after the request's end counts nothing.
	released bool
}

func (p *AccountPool) NewLease() *Lease { return &Lease{pool: p} }

// Take counts the request on the account, for a call that did not go through a pick.
func (l *Lease) Take(id string) {
	l.pool.mu.Lock()
	defer l.pool.mu.Unlock()
	l.moveLocked(id)
}

// Release gives the lease back. Further calls do nothing.
func (l *Lease) Release() {
	l.pool.mu.Lock()
	defer l.pool.mu.Unlock()
	l.moveLocked("")
	l.released = true
}

func (l *Lease) moveLocked(id string) {
	if l == nil || l.released || l.id == id {
		return
	}
	p := l.pool
	if l.id != "" {
		p.inFlight[l.id]--
		if p.inFlight[l.id] <= 0 {
			delete(p.inFlight, l.id)
		}
	}
	if id != "" {
		if p.inFlight == nil {
			p.inFlight = make(map[string]int)
		}
		p.inFlight[id]++
	}
	l.id = id
}

// InFlight is how many client requests run on the account now.
func (p *AccountPool) InFlight(id string) int {
	p.mu.RLock()
	defer p.mu.RUnlock()
	return p.inFlight[id]
}

// leastBusyLocked is the least-busy routing mode's pick: of the accounts that can serve model
// right now, the one with the fewest requests in flight for its weight, as nginx's least_conn
// counts connections. Ties go to the weighted rotation from its cursor on, so an idle pool
// shares requests as weighted mode does instead of always using the first account.
func (p *AccountPool) leastBusyLocked(model string, excluded map[string]bool) *config.Account {
	allowOverUsage := config.GetAllowOverUsage()
	now := time.Now()
	least := make(map[int]bool)
	bestCount, bestWeight := 0, 1
	for i := range p.accounts {
		acc := &p.accounts[i]
		if !p.canServeLocked(acc, model, excluded, now, allowOverUsage) {
			continue
		}
		count, weight := p.inFlight[acc.ID], effectiveWeight(acc.Weight)
		//! count/weight compared by cross-multiplying, so equal loads tie exactly.
		diff := count*bestWeight - bestCount*weight
		if len(least) == 0 || diff < 0 {
			clear(least)
			bestCount, bestWeight = count, weight
		} else if diff > 0 {
			continue
		}
		least[i] = true
	}
	n := uint64(len(p.rotation))
	for i := uint64(0); i < n && len(least) > 0; i++ {
		slot := (p.currentIndex + i) % n
		if idx := p.rotation[slot]; least[idx] {
			accCopy := p.accounts[idx]
			p.currentIndex = (slot + 1) % n
			p.noteRPMStartLocked(accCopy.ID)
			return &accCopy
		}
	}
	return nil
}
