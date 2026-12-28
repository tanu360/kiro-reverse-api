package proxy

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
)

// kiroSuspendedReason is the reason in Kiro's answer for an account it suspended.
const kiroSuspendedReason = "TEMPORARILY_SUSPENDED"

// suspendedError is Kiro's answer that it suspended the account, whatever status it came with.
// It is made where the answer is read, by isSuspensionAnswer; its text proves nothing later on.
type suspendedError struct{ message string }

func (e *suspendedError) Error() string { return e.message }

// isSuspensionError reports whether err is Kiro's answer that it suspended the account.
func isSuspensionError(err error) bool {
	var suspended *suspendedError
	if errors.As(err, &suspended) {
		return true
	}
	var answer *kiroHTTPError
	return errors.As(err, &answer) && isSuspensionAnswer(answer.status, answer.body)
}

// isSuspensionAnswer reports whether an answer of Kiro's (status 0 for a stream error) says it
// suspended the account. A 403 is about the account, so its sentence is enough. At any other
// status only the reason field counts: a 400 repeats text from the request, and matching its
// words let a client get one account after another banned.
func isSuspensionAnswer(status int, body string) bool {
	return hasSuspendedReason([]byte(body)) || status == http.StatusForbidden && isSuspensionSentence(body)
}

func hasSuspendedReason(body []byte) bool {
	return hasKiroReason(body, kiroSuspendedReason)
}

// hasKiroReason reports whether a JSON answer gives reason as its own, in {"reason"} or
// {"error": {"reason"}}, not only repeats the word in its text.
func hasKiroReason(body []byte, reason string) bool {
	var answer struct {
		Reason string `json:"reason"`
		Error  struct {
			Reason string `json:"reason"`
		} `json:"error"`
	}
	//! The error is ignored: an "error" that is a plain string still leaves the outer reason read.
	_ = json.Unmarshal(body, &answer)
	return answer.Reason == reason || answer.Error.Reason == reason
}

func isSuspensionSentence(text string) bool {
	text = strings.ToLower(text)
	//! Kiro also answers a suspension with a 403 saying it "locked your account"; without
	//! this match that 403 fell through to the auth case and read as a token problem.
	return strings.Contains(text, "temporarily_suspended") ||
		strings.Contains(text, "temporarily is suspended") ||
		strings.Contains(text, "account suspended") ||
		strings.Contains(text, "locked your account")
}

// isSuspensionLogText applies isSuspensionAnswer to an error's text, for the error type in the
// request log: "HTTP 403 from Kiro IDE: {...}". The answer is all that follows the first ": ".
// status is used when the words before it name none.
func isSuspensionLogText(status int, text string) bool {
	source, answer, found := strings.Cut(text, ": ")
	if !found {
		return isSuspensionAnswer(status, text)
	}
	if named := httpStatusInText(source); named != 0 {
		status = named
	}
	return isSuspensionAnswer(status, answer)
}
