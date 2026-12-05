package proxy

import "testing"

func TestExportSubscriptionTypeKeepsPaidPlansPaid(t *testing.T) {
	// Kiro Account Manager knows Free, Pro and Pro_Plus only: every plan above Pro
	// exports as its highest tier, never as a lower one.
	for stored, want := range map[string]string{
		"":         "Free",
		"FREE":     "Free",
		"PRO":      "Pro",
		"PRO_PLUS": "Pro_Plus",
		"PRO_MAX":  "Pro_Plus",
		"POWER":    "Pro_Plus",
	} {
		if got := exportSubscriptionType(stored); got != want {
			t.Errorf("exportSubscriptionType(%q) = %q, want %q", stored, got, want)
		}
	}
}
