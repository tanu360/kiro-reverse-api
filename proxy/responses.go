package proxy

import (
	"encoding/json"
	"fmt"
	"strings"
)

type OpenAIResponsesRequest struct {
	Model              string                    `json:"model"`
	Input              json.RawMessage           `json:"input"`
	Instructions       interface{}               `json:"instructions,omitempty"`
	PreviousResponseID string                    `json:"previous_response_id,omitempty"`
	Stream             bool                      `json:"stream,omitempty"`
	MaxOutputTokens    int                       `json:"max_output_tokens,omitempty"`
	Temperature        float64                   `json:"temperature,omitempty"`
	TopP               float64                   `json:"top_p,omitempty"`
	Tools              []OpenAIResponsesTool     `json:"tools,omitempty"`
	ToolChoice         interface{}               `json:"tool_choice,omitempty"`
	Text               *OpenAIResponsesText      `json:"text,omitempty"`
	Reasoning          *OpenAIResponsesReasoning `json:"reasoning,omitempty"`
	Store              *bool                     `json:"store,omitempty"`
	Metadata           map[string]interface{}    `json:"metadata,omitempty"`
	Include            []string                  `json:"include,omitempty"`
	PromptCacheKey     string                    `json:"prompt_cache_key,omitempty"`
}

type OpenAIResponsesReasoning struct {
	Effort string `json:"effort,omitempty"`
}

type OpenAIResponsesText struct {
	Format map[string]interface{} `json:"format,omitempty"`
	// formatRaw is format as the client wrote it; set by UnmarshalJSON in structured_output.go.
	formatRaw json.RawMessage
}

type OpenAIResponsesTool struct {
	Type        string                 `json:"type"`
	Execution   string                 `json:"execution,omitempty"`
	Name        string                 `json:"name,omitempty"`
	Description string                 `json:"description,omitempty"`
	Parameters  interface{}            `json:"parameters,omitempty"`
	Tools       []OpenAIResponsesTool  `json:"tools,omitempty"`
	Format      map[string]interface{} `json:"format,omitempty"`
	Function    struct {
		Name        string      `json:"name"`
		Description string      `json:"description,omitempty"`
		Parameters  interface{} `json:"parameters,omitempty"`
	} `json:"function,omitempty"`
}

type responsesPreparedRequest struct {
	OpenAIRequest    OpenAIRequest
	CurrentMessages  []OpenAIMessage
	StoredMessages   []OpenAIMessage
	Store            bool
	Metadata         map[string]interface{}
	PreviousResponse string
	ToolIdentities   map[string]responsesToolIdentity
	StructuredOutput *structuredOutputSpec
	// SearchSources is whether the client asked, with include, for each web_search_call's sources.
	SearchSources bool
}

func prepareResponsesRequest(req *OpenAIResponsesRequest, previous []OpenAIMessage) (*responsesPreparedRequest, string) {
	if strings.TrimSpace(req.Model) == "" {
		return nil, "model is required"
	}
	structuredOutput, msg := parseResponsesTextFormat(req.Text)
	if msg != "" {
		return nil, msg
	}

	extra, err := extractInputResponsesTools(req.Input)
	if err != nil {
		return nil, err.Error()
	}
	declarations := append(append([]OpenAIResponsesTool(nil), req.Tools...), extra...)
	identities, err := responsesToolIdentities(declarations)
	if err != nil {
		return nil, err.Error()
	}
	tools, msg := convertResponsesTools(declarations, req.ToolChoice)
	if msg != "" {
		return nil, msg
	}

	currentMessages, err := responsesInputToMessages(req.Input)
	if err != nil {
		return nil, err.Error()
	}
	if len(currentMessages) == 0 {
		if unreadable := unreadableResponsesInput(req.Input); unreadable != "" {
			return nil, unreadable
		}
		return nil, "input is required"
	}

	messagesForKiro := make([]OpenAIMessage, 0, len(previous)+len(currentMessages)+1)
	//! First, before the stored turns: a later system message stays in place, and instructions are
	//! not stored, so between the turns they would move, and break the prompt cache, every turn.
	if instructionText := strings.TrimSpace(extractOpenAIMessageText(responsesContentToOpenAIContent(req.Instructions))); instructionText != "" {
		messagesForKiro = append(messagesForKiro, OpenAIMessage{Role: "system", Content: instructionText})
	}
	messagesForKiro = append(messagesForKiro, previous...)
	messagesForKiro = append(messagesForKiro, currentMessages...)

	openaiReq := OpenAIRequest{
		Model:           req.Model,
		Messages:        messagesForKiro,
		MaxTokens:       req.MaxOutputTokens,
		Temperature:     req.Temperature,
		TopP:            req.TopP,
		Stream:          req.Stream,
		Tools:           tools,
		ToolChoice:      req.ToolChoice,
		ReasoningEffort: reqReasoningEffort(req),
		PromptCacheKey:  req.PromptCacheKey,
	}
	if msg := validateOpenAIRequestShapeAs(&openaiReq, responsesRequestChecks); msg != "" {
		if msg == responsesRequestChecks.noNonSystem || msg == responsesRequestChecks.noUserText {
			if unreadable := unreadableResponsesInput(req.Input); unreadable != "" {
				return nil, unreadable
			}
		}
		return nil, msg
	}

	store := true
	if req.Store != nil {
		store = *req.Store
	}

	storedMessages := make([]OpenAIMessage, 0, len(previous)+len(currentMessages))
	storedMessages = append(storedMessages, previous...)
	storedMessages = append(storedMessages, currentMessages...)

	return &responsesPreparedRequest{
		OpenAIRequest:    openaiReq,
		CurrentMessages:  currentMessages,
		StoredMessages:   storedMessages,
		Store:            store,
		Metadata:         req.Metadata,
		PreviousResponse: req.PreviousResponseID,
		ToolIdentities:   identities,
		StructuredOutput: structuredOutput,
		SearchSources:    responsesIncludes(req.Include, includeWebSearchSources),
	}, ""
}

func reqReasoningEffort(req *OpenAIResponsesRequest) string {
	if req == nil || req.Reasoning == nil {
		return ""
	}
	return req.Reasoning.Effort
}

func convertResponsesTools(tools []OpenAIResponsesTool, toolChoice interface{}) ([]OpenAITool, string) {
	if msg := validateResponsesToolChoice(toolChoice); msg != "" {
		return nil, msg
	}
	if choice, ok := toolChoice.(string); ok && strings.ToLower(strings.TrimSpace(choice)) == "none" {
		return nil, ""
	}

	result := make([]OpenAITool, 0, len(tools))
	seen := make(map[string]OpenAITool)
	for _, tool := range tools {
		converted, msg := convertResponsesTool(tool, "")
		if msg != "" {
			return nil, msg
		}
		for _, item := range converted {
			if prior, exists := seen[item.Function.Name]; exists {
				if canonicalizeCacheValue(prior) != canonicalizeCacheValue(item) {
					return nil, "conflicting Responses tool declarations: " + item.Function.Name
				}
				continue
			}
			seen[item.Function.Name] = item
			result = append(result, item)
		}
	}
	return result, ""
}

func convertResponsesTool(tool OpenAIResponsesTool, namespace string) ([]OpenAITool, string) {
	toolType := strings.ToLower(strings.TrimSpace(tool.Type))
	if toolType == "" && tool.Function.Name != "" {
		toolType = "function"
	}

	if toolType == "namespace" {
		result := make([]OpenAITool, 0, len(tool.Tools))
		childNamespace := qualifiedResponsesToolName(namespace, tool.Name)
		for _, child := range tool.Tools {
			converted, msg := convertResponsesTool(child, childNamespace)
			if msg != "" {
				return nil, msg
			}
			result = append(result, converted...)
		}
		return result, ""
	}

	var name, description string
	var parameters interface{}
	if isHostedWebSearchToolType(toolType) {
		name = webSearchToolName
		description = "Search the web for current information."
		parameters = webSearchInputSchema()
	} else {
		switch toolType {
		case "function":
			name = firstNonEmpty(tool.Function.Name, tool.Name)
			description = firstNonEmpty(tool.Function.Description, tool.Description)
			parameters = tool.Function.Parameters
			if parameters == nil {
				parameters = tool.Parameters
			}
		case "custom":
			name = tool.Name
			description = customToolDescription(tool)
			parameters = map[string]interface{}{"type": "object", "properties": map[string]interface{}{"input": map[string]interface{}{"type": "string", "description": "The raw text to pass to this custom tool."}}, "required": []string{"input"}}
		case toolSearchToolType:
			if !isClientToolSearch(tool) {
				return nil, ""
			}
			name = toolSearchToolType
			description = tool.Description
			parameters = tool.Parameters
		default:
			return nil, ""
		}
	}

	name = strings.TrimSpace(name)
	if name == "" {
		return nil, "Responses tool name is required"
	}
	if parameters == nil {
		parameters = map[string]interface{}{"type": "object", "properties": map[string]interface{}{}}
	}

	var converted OpenAITool
	converted.HostedWebSearch = isHostedWebSearchToolType(toolType)
	converted.Type = "function"
	converted.Function.Name = qualifiedResponsesToolName(namespace, name)
	converted.Function.Description = description
	converted.Function.Parameters = parameters
	return []OpenAITool{converted}, ""
}

func qualifiedResponsesToolName(namespace, name string) string {
	namespace = strings.TrimSpace(namespace)
	name = strings.TrimSpace(name)
	if namespace == "" {
		return name
	}
	if name == "" {
		return namespace
	}
	if strings.HasPrefix(name, namespace+"__") {
		return name
	}
	return namespace + "__" + name
}

func validateResponsesToolChoice(toolChoice interface{}) string {
	if toolChoice == nil {
		return ""
	}
	switch choice := toolChoice.(type) {
	case string:
		switch strings.ToLower(strings.TrimSpace(choice)) {
		case "", "auto", "none", "required":
			return ""
		default:
			return "unsupported tool_choice: " + choice
		}
	default:
		return ""
	}
}

func responsesInputToMessages(raw json.RawMessage) ([]OpenAIMessage, error) {
	if len(raw) == 0 || strings.TrimSpace(string(raw)) == "" || string(raw) == "null" {
		return nil, nil
	}

	var text string
	if err := json.Unmarshal(raw, &text); err == nil {
		if strings.TrimSpace(text) == "" {
			return nil, nil
		}
		return []OpenAIMessage{{Role: "user", Content: text}}, nil
	}

	var arr []interface{}
	if err := json.Unmarshal(raw, &arr); err == nil {
		var messages []OpenAIMessage
		for i, item := range arr {
			itemMessages, err := responseInputItemToMessages(item, fmt.Sprintf("input[%d]", i))
			if err != nil {
				return nil, err
			}
			messages = appendResponseMessages(messages, itemMessages...)
		}
		return messages, nil
	}

	var obj map[string]interface{}
	if err := json.Unmarshal(raw, &obj); err == nil {
		return responseInputItemToMessages(obj, "input")
	}

	var value interface{}
	_ = json.Unmarshal(raw, &value)
	return nil, fmt.Errorf("input must be a string or an array, not %s", jsonValueKind(value))
}

// validateResponsesMessageItem checks a message input item's role and content type. field
// names the item as the client wrote it (input[2]); its chat message index differs.
func validateResponsesMessageItem(obj map[string]interface{}, field string) error {
	rawRole, _ := obj["role"].(string)
	switch strings.ToLower(strings.TrimSpace(rawRole)) {
	//! "tool" is not a Responses role, but it was always passed through as a chat tool turn.
	case "", "user", "assistant", "system", "developer", "tool":
	default:
		return fmt.Errorf("%s.role must be one of user, assistant, system or developer, got %q", field, rawRole)
	}
	switch content := obj["content"].(type) {
	case bool, float64, json.Number:
		return fmt.Errorf("%s.content must be a string or an array of content parts, not %s", field, jsonValueKind(content))
	}
	if j, part := firstNonObjectPart(obj["content"]); j >= 0 {
		return fmt.Errorf("%s.content[%d] must be an object, not %s", field, j, jsonValueKind(part))
	}
	return nil
}

func appendResponseMessages(messages []OpenAIMessage, next ...OpenAIMessage) []OpenAIMessage {
	for _, msg := range next {
		if len(messages) > 0 &&
			messages[len(messages)-1].Role == "assistant" &&
			msg.Role == "assistant" &&
			len(messages[len(messages)-1].ToolCalls) > 0 &&
			len(msg.ToolCalls) > 0 &&
			strings.TrimSpace(extractOpenAIMessageText(messages[len(messages)-1].Content)) == "" &&
			strings.TrimSpace(extractOpenAIMessageText(msg.Content)) == "" {
			messages[len(messages)-1].ToolCalls = append(messages[len(messages)-1].ToolCalls, msg.ToolCalls...)
			continue
		}
		messages = append(messages, msg)
	}
	return messages
}

// responseInputItemToMessages turns one input item into chat messages. field names the item
// in error messages: input[i], or input when the whole input is one object.
func responseInputItemToMessages(item interface{}, field string) ([]OpenAIMessage, error) {
	obj, ok := item.(map[string]interface{})
	if !ok {
		return nil, fmt.Errorf("%s must be an object, not %s", field, jsonValueKind(item))
	}

	itemType, _ := obj["type"].(string)
	role, _ := obj["role"].(string)
	role = normalizeResponsesRole(role)

	switch itemType {
	case "additional_tools":
		return nil, nil
	case "compaction", "compaction_summary", "context_compaction":
		return compactionItemMessages(obj, field)
	case "reasoning":
		//! Reasoning reaches Kiro only as signed reasoning, never as text (thinking_history.go);
		//! a Responses reasoning item has no Kiro signature, so it is dropped even with a role.
		return nil, nil
	case "agent_message":
		var parts []string
		if content, ok := obj["content"].([]interface{}); ok {
			for _, value := range content {
				if part, ok := value.(map[string]interface{}); ok {
					if text := firstString(part["text"], part["encrypted_content"]); text != "" {
						parts = append(parts, text)
					}
				}
			}
		}
		if len(parts) == 0 {
			return nil, fmt.Errorf("%s.content must hold text for an agent_message", field)
		}
		return []OpenAIMessage{{Role: "user", Content: strings.Join(parts, "\n")}}, nil
	case "", "message":
		if err := validateResponsesMessageItem(obj, field); err != nil {
			return nil, err
		}
		if role == "" {
			role = "user"
		}
		return []OpenAIMessage{{Role: role, Content: responsesContentToOpenAIContent(obj["content"])}}, nil
	case "input_text":
		return []OpenAIMessage{{Role: "user", Content: responseTextFromItem(obj)}}, nil
	case "output_text":
		return []OpenAIMessage{{Role: "assistant", Content: responseTextFromItem(obj)}}, nil
	case "function_call_output", "custom_tool_call_output":
		callID := firstString(obj["call_id"], obj["tool_call_id"], obj["id"])
		return []OpenAIMessage{{Role: "tool", ToolCallID: callID, Content: responsesContentToOpenAIContent(firstExisting(obj, "output", "content"))}}, nil
	case "tool_search_call":
		callID := firstString(obj["call_id"])
		if callID == "" {
			return nil, nil
		}
		arguments := firstString(obj["arguments"])
		if arguments == "" {
			b, _ := json.Marshal(obj["arguments"])
			arguments = string(b)
		}
		tc := ToolCall{ID: callID, Type: "function"}
		tc.Function.Name = toolSearchToolType
		tc.Function.Arguments = arguments
		return []OpenAIMessage{{Role: "assistant", Content: nil, ToolCalls: []ToolCall{tc}}}, nil
	case "tool_search_output":
		callID := firstString(obj["call_id"])
		if callID == "" {
			return nil, nil
		}
		return []OpenAIMessage{{Role: "tool", ToolCallID: callID, Content: toolSearchOutputText(obj["tools"])}}, nil
	case "function_call", "custom_tool_call":
		callID := firstString(obj["call_id"], obj["id"])
		name := qualifiedResponsesToolName(firstString(obj["namespace"]), firstString(obj["name"]))
		arguments := firstString(obj["arguments"])
		if itemType == "custom_tool_call" {
			input, ok := obj["input"].(string)
			if !ok {
				return nil, fmt.Errorf("%s.input must be a string", field)
			}
			b, _ := json.Marshal(map[string]string{"input": input})
			arguments = string(b)
		}
		if arguments == "" {
			if rawArgs, ok := obj["arguments"]; ok {
				if b, err := json.Marshal(rawArgs); err == nil {
					arguments = string(b)
				}
			}
		}
		tc := ToolCall{ID: callID, Type: "function"}
		tc.Function.Name = name
		tc.Function.Arguments = arguments
		return []OpenAIMessage{{Role: "assistant", Content: nil, ToolCalls: []ToolCall{tc}}}, nil
	default:
		if role != "" {
			if err := validateResponsesMessageItem(obj, field); err != nil {
				return nil, err
			}
			return []OpenAIMessage{{Role: role, Content: responsesContentToOpenAIContent(obj["content"])}}, nil
		}
		if strings.HasSuffix(itemType, "_output") {
			//! What a client's tool answered is news to the model; as a content part the
			//! translation cannot read, it becomes a note. Other items replay earlier output.
			return []OpenAIMessage{{Role: "user", Content: []interface{}{obj}}}, nil
		}
		if strings.TrimSpace(itemType) != "" {
			return nil, nil
		}
		return nil, fmt.Errorf("%s.type %q is not a Responses input item type", field, itemType)
	}
}

func responsesContentToOpenAIContent(content interface{}) interface{} {
	switch value := content.(type) {
	case nil:
		return nil
	case string:
		return value
	case []interface{}:
		parts := make([]interface{}, 0, len(value))
		for _, part := range value {
			parts = append(parts, responsesContentPartToOpenAI(part))
		}
		return parts
	case map[string]interface{}:
		return responsesContentPartToOpenAI(value)
	default:
		return value
	}
}

func responsesContentPartToOpenAI(part interface{}) interface{} {
	obj, ok := part.(map[string]interface{})
	if !ok {
		return part
	}
	partType, _ := obj["type"].(string)
	switch partType {
	case "input_text", "output_text":
		return map[string]interface{}{"type": "text", "text": responseTextFromItem(obj)}
	case "refusal":
		//! A refusal part carries its text in "refusal", not "text".
		return map[string]interface{}{"type": "text", "text": firstString(obj["refusal"], obj["text"])}
	default:
		return obj
	}
}

func normalizeResponsesRole(role string) string {
	switch strings.ToLower(strings.TrimSpace(role)) {
	case "developer", "system":
		return "system"
	case "assistant", "tool", "user":
		return strings.ToLower(strings.TrimSpace(role))
	default:
		return strings.ToLower(strings.TrimSpace(role))
	}
}

func responseTextFromItem(obj map[string]interface{}) string {
	return firstString(obj["text"], obj["content"], obj["output"])
}

func firstExisting(obj map[string]interface{}, keys ...string) interface{} {
	for _, key := range keys {
		if value, ok := obj[key]; ok {
			return value
		}
	}
	return nil
}

func firstString(values ...interface{}) string {
	for _, value := range values {
		if s, ok := value.(string); ok && s != "" {
			return s
		}
	}
	return ""
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return value
		}
	}
	return ""
}
