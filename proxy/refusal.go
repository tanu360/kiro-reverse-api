package proxy

import (
	"net/http"
	"strings"

	"github.com/google/uuid"
)

// kiroRefusal is what Kiro says about a turn it refused: metadataEvent's stopDetails.refusal.
// Either field can be missing.
type kiroRefusal struct {
	Category    string
	Explanation string
}

// restrictedModelText opens the explanation Kiro gives when the account may not use the model:
// "Your access to this model is restricted. ...".
const restrictedModelText = "Your access to this model is restricted"

// isRefusalStop reports whether a turn ended because Kiro or the model refused it.
func isRefusalStop(stopReason string) bool {
	return mapClaudeStopReason(stopReason, 0) == "refusal"
}

// eventRefusal reads stopDetails.refusal from the event or its metadata envelope.
func eventRefusal(event map[string]interface{}) (kiroRefusal, bool) {
	for _, envelope := range []interface{}{event, event["metadata"], event["metadataEvent"]} {
		fields, _ := envelope.(map[string]interface{})
		details, _ := fields["stopDetails"].(map[string]interface{})
		if refusal, ok := details["refusal"].(map[string]interface{}); ok {
			return kiroRefusal{
				Category:    strings.ToLower(firstStringField(refusal, "category")),
				Explanation: strings.TrimSpace(firstStringField(refusal, "explanation")),
			}, true
		}
	}
	return kiroRefusal{}, false
}

// restrictedModelError turns a refusal that is about the account, not the prompt, into the
// error an unusable model gives, so another account can answer. nil for every other refusal.
func (r kiroRefusal) restrictedModelError() error {
	//! Only the explanation, and only this sentence: a model may write the same words in an answer.
	rest, ok := strings.CutPrefix(r.Explanation, restrictedModelText)
	if !ok || (rest != "" && rest[0] != '.') {
		return nil
	}
	return &upstreamClientError{status: http.StatusBadRequest, message: r.Explanation}
}

// refusedRequestPrefix opens the request log's message for a call the model refused.
const refusedRequestPrefix = "The model refused this request"

// errorTypeRefusal is the request log's type for a refused call. The row stays a success:
// the account answered and may have billed the turn.
const errorTypeRefusal = "refusal"

func (r kiroRefusal) logMessage() string {
	message := refusedRequestPrefix
	if r.Category != "" {
		message += " (" + r.Category + ")"
	}
	if r.Explanation == "" {
		return message + "."
	}
	return message + ": " + r.Explanation
}

// ClaudeStopDetails is the Anthropic API's stop_details of a refused message.
type ClaudeStopDetails struct {
	Type        string  `json:"type"`
	Category    *string `json:"category"`
	Explanation *string `json:"explanation"`
}

// claudeStopDetails is stop_details for a stop reason: set for a refusal, else nil.
func claudeStopDetails(stopReason string, refusal kiroRefusal) *ClaudeStopDetails {
	if stopReason != "refusal" {
		return nil
	}
	details := &ClaudeStopDetails{Type: "refusal"}
	if refusal.Category != "" {
		details.Category = &refusal.Category
	}
	if refusal.Explanation != "" {
		details.Explanation = &refusal.Explanation
	}
	return details
}

// claudeStopDelta is message_delta's delta: the stop fields that end a streamed message.
func claudeStopDelta(stopReason string, stopSequence *string, refusal kiroRefusal) map[string]interface{} {
	delta := map[string]interface{}{"stop_reason": stopReason, "stop_sequence": stopSequence}
	if details := claudeStopDetails(stopReason, refusal); details != nil {
		delta["stop_details"] = details
	}
	return delta
}

// responsesRefusalItem is the Responses API message that says why the model refused.
func responsesRefusalItem(explanation string) map[string]interface{} {
	return map[string]interface{}{
		"id":      "msg_" + uuid.NewString(),
		"type":    "message",
		"status":  "completed",
		"role":    "assistant",
		"content": []map[string]interface{}{{"type": "refusal", "refusal": explanation}},
	}
}

func isResponsesRefusalItem(item map[string]interface{}) bool {
	parts, _ := item["content"].([]map[string]interface{})
	return len(parts) == 1 && parts[0]["type"] == "refusal"
}

// sendResponsesRefusal streams a refusal item the way the Responses API streams one.
func sendResponsesRefusal(w http.ResponseWriter, flusher http.Flusher, outputIndex int, item map[string]interface{}) {
	part := item["content"].([]map[string]interface{})[0]
	send := func(event string, fields map[string]interface{}) {
		fields["type"], fields["output_index"] = event, outputIndex
		sendResponsesSSE(w, flusher, event, fields)
	}
	send("response.output_item.added", map[string]interface{}{"item": map[string]interface{}{
		"id": item["id"], "type": "message", "status": "in_progress", "role": "assistant", "content": []interface{}{},
	}})
	send("response.content_part.added", map[string]interface{}{"item_id": item["id"], "content_index": 0, "part": map[string]interface{}{"type": "refusal", "refusal": ""}})
	send("response.refusal.delta", map[string]interface{}{"item_id": item["id"], "content_index": 0, "delta": part["refusal"]})
	send("response.refusal.done", map[string]interface{}{"item_id": item["id"], "content_index": 0, "refusal": part["refusal"]})
	send("response.content_part.done", map[string]interface{}{"item_id": item["id"], "content_index": 0, "part": part})
	send("response.output_item.done", map[string]interface{}{"item": item})
}
