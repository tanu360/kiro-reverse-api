package proxy

import (
	"crypto/sha256"
	"encoding/hex"
)

// kiroToolUseIDMaxLen is the longest tool call ID Kiro accepts.
const kiroToolUseIDMaxLen = 64

//! Kiro takes tool call IDs of 1 to 64 characters from [A-Za-z0-9_-] on every model. A longer
//! one fails with "Invalid tool use format"; `/` or a space fails on every model; `.` and `:`
//! fail on Claude models (TOOL_SCHEMA_INVALID). Clients write IDs such as `functions.read:0`.

// kiroToolUseID maps a client tool call ID Kiro would reject to `toolu_` and the first 58 hex
// digits of its SHA-256. One ID always maps the same way, so a call and its result stay paired.
// An ID Kiro accepts, and an empty one, pass unchanged.
func kiroToolUseID(id string) string {
	if id == "" || kiroAcceptsToolUseID(id) {
		return id
	}
	sum := sha256.Sum256([]byte(id))
	const prefix = "toolu_"
	return prefix + hex.EncodeToString(sum[:])[:kiroToolUseIDMaxLen-len(prefix)]
}

func kiroAcceptsToolUseID(id string) bool {
	if len(id) > kiroToolUseIDMaxLen {
		return false
	}
	for i := 0; i < len(id); i++ {
		c := id[i]
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '_' || c == '-') {
			return false
		}
	}
	return true
}
