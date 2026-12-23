package auth

import (
	"fmt"
	"net/http"
	"strings"
)

// RefreshError is a token endpoint's answer other than 200.
type RefreshError struct {
	Status int
	Body   string
}

func (e *RefreshError) Error() string { return fmt.Sprintf("refresh failed: %d %s", e.Status, e.Body) }

// LoginDead reports an answer that no later refresh can change, so the account needs a new sign-in.
func (e *RefreshError) LoginDead() bool {
	//! A firewall or proxy page, not the endpoint's own word.
	if IsHTMLBody(e.Body) {
		return false
	}
	switch e.Status {
	case http.StatusUnauthorized, http.StatusForbidden:
		return true
	case http.StatusBadRequest:
		body := strings.ToLower(e.Body)
		return strings.Contains(body, "invalid_grant") || strings.Contains(body, "invalidgrant")
	}
	return false
}

// IsHTMLBody reports a web page where an API answers JSON or plain text.
func IsHTMLBody(body string) bool { return strings.HasPrefix(strings.TrimSpace(body), "<") }
