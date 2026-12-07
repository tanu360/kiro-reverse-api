package proxy

import (
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"maps"
	"math"
	"strings"
)

//! Image parts used to be estimated as their JSON, so a 200 KB screenshot counted as
//! ~44k tokens and inflated API-key quota reservations. Anthropic bills an image at
//! about width*height/750 tokens and downscales anything larger to ~1600 tokens.

const maxImageTokens = 1600

// estimateImageDataTokens estimates a base64 image from its header dimensions,
// falling back to maxImageTokens when they cannot be read.
func estimateImageDataTokens(data string) int {
	w, h := imageDimensions(data)
	if w <= 0 || h <= 0 {
		return maxImageTokens
	}
	if lim, on := currentImageResizeLimits(); on {
		w, h = fitWithin(w, h, lim.maxDim)
	}
	tokens := int(math.Ceil(float64(w) * float64(h) / 750))
	return min(max(tokens, 1), maxImageTokens)
}

func imageDimensions(data string) (int, int) {
	data = strings.TrimSpace(data)
	if head, err := base64.StdEncoding.DecodeString(data[:min(len(data), 40)]); err == nil {
		if w, h, ok := webpDimensions(head); ok {
			return w, h
		}
	}
	cfg, _, err := image.DecodeConfig(base64.NewDecoder(base64.StdEncoding, strings.NewReader(data)))
	if err != nil {
		return 0, 0
	}
	return cfg.Width, cfg.Height
}

func webpDimensions(b []byte) (int, int, bool) {
	if len(b) < 30 || string(b[0:4]) != "RIFF" || string(b[8:12]) != "WEBP" {
		return 0, 0, false
	}
	switch string(b[12:16]) {
	case "VP8X":
		return 1 + (int(b[24]) | int(b[25])<<8 | int(b[26])<<16), 1 + (int(b[27]) | int(b[28])<<8 | int(b[29])<<16), true
	case "VP8L":
		bits := binary.LittleEndian.Uint32(b[21:25])
		return 1 + int(bits&0x3FFF), 1 + int(bits>>14&0x3FFF), true
	case "VP8 ":
		return int(binary.LittleEndian.Uint16(b[26:28]) & 0x3FFF), int(binary.LittleEndian.Uint16(b[28:30]) & 0x3FFF), true
	}
	return 0, 0, false
}

func estimateClaudeImageTokens(block map[string]interface{}) int {
	if img := extractImageFromClaudeBlock(block); img != nil {
		return estimateImageDataTokens(img.Source.Bytes)
	}
	return maxImageTokens
}

func isOpenAIImagePart(part map[string]interface{}) bool {
	switch partType, _ := part["type"].(string); partType {
	case "image", "image_url", "input_image":
		return true
	}
	return extractImageFromOpenAIPart(part) != nil
}

// estimateOpenAIImageTokens sums the image parts of OpenAI content and reports
// whether there were any.
func estimateOpenAIImageTokens(content interface{}) (int, bool) {
	var parts []interface{}
	switch value := content.(type) {
	case []interface{}:
		parts = value
	case map[string]interface{}:
		parts = []interface{}{value}
	}
	total, found := 0, false
	for _, p := range parts {
		part, ok := p.(map[string]interface{})
		if !ok || !isOpenAIImagePart(part) {
			continue
		}
		found = true
		if img := extractImageFromOpenAIPart(part); img != nil {
			total += estimateImageDataTokens(img.Source.Bytes)
		} else {
			total += maxImageTokens
		}
	}
	return total, found
}

// estimateApproxTokens ranges over text's runes without a []rune copy, which for
// a document's base64 was four times its size.
func estimateApproxTokens(text string) int {
	var length, regularAscii, digits, symbols, nonASCII int
	for _, r := range text {
		length++
		switch {
		case r >= 0x80:
			nonASCII++
		case r >= '0' && r <= '9':
			digits++
		case (r >= '!' && r <= '/') || (r >= ':' && r <= '@') || (r >= '[' && r <= '`') || (r >= '{' && r <= '~'):
			symbols++
		default:
			regularAscii++
		}
	}
	if length == 0 {
		return 0
	}
	if length < 5 {
		return max(1, int(math.Ceil(float64(length)/3.0)))
	}

	estimated := int(math.Ceil(
		float64(regularAscii)/4.5 +
			float64(digits)/2.0 +
			float64(symbols)/1.5 +
			float64(nonASCII)/1.5,
	))

	if estimated < 1 {
		return 1
	}
	return estimated
}

func estimateClaudeRequestInputTokens(req *ClaudeRequest) int {
	if req == nil {
		return 0
	}

	total := estimateClaudeValueTokens(req.System)

	for _, msg := range req.Messages {
		total += estimateClaudeValueTokens(msg.Content)
	}

	for _, tool := range req.Tools {
		total += estimateClaudeToolTokens(tool)
	}

	return total
}

func estimateClaudeToolTokens(tool ClaudeTool) int {
	return estimateApproxTokens(tool.Name) + estimateApproxTokens(tool.Description) + estimateJSONTokens(tool.InputSchema)
}

func estimateClaudeOutputTokens(content, thinkingContent string, toolUses []KiroToolUse) int {
	total := estimateApproxTokens(content)
	total += estimateApproxTokens(thinkingContent)

	for _, tu := range toolUses {
		total += estimateApproxTokens(tu.Name)
		total += estimateJSONTokens(tu.Input)
	}

	return total
}

func estimateClaudeValueTokens(v interface{}) int {
	switch value := v.(type) {
	case nil:
		return 0
	case string:
		return estimateApproxTokens(value)
	case []interface{}:
		total := 0
		for _, part := range value {
			total += estimateClaudeValueTokens(part)
		}
		return total
	case map[string]interface{}:
		typeName, _ := value["type"].(string)
		switch typeName {
		case "text":
			if text, ok := value["text"].(string); ok {
				return estimateApproxTokens(text)
			}
		case "thinking":
			if thinking, ok := value["thinking"].(string); ok {
				return estimateApproxTokens(thinking)
			}
		case "tool_use":
			total := 0
			if name, ok := value["name"].(string); ok {
				total += estimateApproxTokens(name)
			}
			if input, ok := value["input"]; ok {
				total += estimateJSONTokens(input)
			}
			if total > 0 {
				return total
			}
		case "tool_result":
			if content, ok := value["content"]; ok {
				return estimateClaudeValueTokens(content)
			}
		case "image", "image_url", "input_image":
			//! image_url and input_image blocks used to count as their JSON, base64
			//! included, though the translator sends them as images.
			return estimateClaudeImageTokens(value)
		}

		total := 0
		if text, ok := value["text"].(string); ok {
			total += estimateApproxTokens(text)
		}
		if thinking, ok := value["thinking"].(string); ok {
			total += estimateApproxTokens(thinking)
		}
		if content, ok := value["content"]; ok {
			total += estimateClaudeValueTokens(content)
		}
		if total > 0 {
			return total
		}

		//! The cache marker is not prompt text, and the next turn moves it on to a
		//! later block: a document counted with it changed its count every turn.
		if _, marked := value["cache_control"]; marked {
			value = maps.Clone(value)
			delete(value, "cache_control")
		}
		return estimateJSONTokens(value)
	default:
		return estimateJSONTokens(value)
	}
}

func estimateJSONTokens(v interface{}) int {
	if v == nil {
		return 0
	}

	b, err := json.Marshal(v)
	if err != nil {
		return 0
	}

	return estimateApproxTokens(string(b))
}

// estimateOpenAIRequestInputTokens counts a Chat Completions request as OpenAIToKiro sends it,
// with the thinking prompt it puts before the system prompt when thinking is on.
func estimateOpenAIRequestInputTokens(req *OpenAIRequest, thinking bool) int {
	if req == nil {
		return 0
	}

	total := 0
	//! The thinking prompt went uncounted, as the Claude estimate counts it
	//! (cloneClaudeRequestForThinking), so the cache profile came out above the estimate.
	if thinking {
		total += estimateApproxTokens(ThinkingModePrompt)
	}

	for _, msg := range req.Messages {
		total += estimateOpenAIMessageTokens(msg)
	}

	//! Every tool counts, though OpenAIToKiro sends none for tool_choice "none" and only the
	//! named one for a named tool_choice: with a long tool list such a request counts thousands
	//! of tokens Kiro never gets. The Claude estimate counts its tools the same way.
	for _, tool := range req.Tools {
		total += estimateApproxTokens(tool.Function.Name)
		total += estimateApproxTokens(tool.Function.Description)
		total += estimateJSONTokens(tool.Function.Parameters)
	}

	return total
}

// estimateOpenAIMessageTokens counts a message as OpenAIToKiro sends it for its role: a user
// message's text, images and documents, an assistant message's answer text and tool calls, a
// tool result's text and images, and a system message's text.
func estimateOpenAIMessageTokens(msg OpenAIMessage) int {
	total := estimateApproxTokens(msg.ToolCallID)
	for _, tc := range msg.ToolCalls {
		total += estimateApproxTokens(tc.Function.Name) + estimateApproxTokens(tc.Function.Arguments)
	}
	//! A file part reaches Kiro as a document only from a user message. Counted for every role,
	//! a tool result or an assistant message holding one counted a document Kiro never got.
	switch msg.Role {
	case "user":
		return total + estimateOpenAIUserContentTokens(msg.Content)
	case "assistant":
		return total + estimateApproxTokens(extractOpenAIAssistantText(msg.Content))
	case "system", "developer":
		return total + estimateApproxTokens(extractOpenAIMessageText(msg.Content))
	default:
		return total + estimateOpenAIContentTokens(msg.Content)
	}
}

// estimateOpenAIUserContentTokens counts a user message's content: with a file, its text,
// images and documents, as the cache profile counts them in the history.
func estimateOpenAIUserContentTokens(content interface{}) int {
	documentTokens := 0
	for _, doc := range extractDocuments(content) {
		documentTokens += estimateDocumentTokens(doc)
	}
	if documentTokens == 0 {
		return estimateOpenAIContentTokens(content)
	}
	text, _ := extractOpenAIUserContent(content)
	imageTokens, _ := estimateOpenAIImageTokens(content)
	return estimateApproxTokens(text) + imageTokens + documentTokens
}

// estimateOpenAIContentTokens counts content as its text and images, or as its JSON when it
// has neither.
func estimateOpenAIContentTokens(content interface{}) int {
	switch value := content.(type) {
	case nil:
		return 0
	case string:
		return estimateApproxTokens(value)
	default:
		if imageTokens, ok := estimateOpenAIImageTokens(value); ok {
			text, _ := extractOpenAIUserContent(value)
			return estimateApproxTokens(text) + imageTokens
		}
		text := extractOpenAIMessageText(value)
		if text != "" {
			return estimateApproxTokens(text)
		}
		return estimateJSONTokens(value)
	}
}

//! A document counts as its base64 text, as a Claude document block counts as its JSON. Kiro
//! counts a PDF by its pages, but the request log held one PDF Kiro counted (one page, about
//! 2,050 tokens), too few to ground a per-page rule.

// estimateDocumentTokens is what a document the translator sends Kiro counts.
func estimateDocumentTokens(doc KiroDocument) int {
	return estimateApproxTokens(doc.Source.Bytes)
}

// estimateKiroToolTokens counts a translated tool as the OpenAI request estimate counts the
// tool it came from.
func estimateKiroToolTokens(tool KiroToolWrapper) int {
	spec := tool.ToolSpecification
	return estimateApproxTokens(spec.Name) + estimateApproxTokens(spec.Description) + estimateJSONTokens(spec.InputSchema.JSON)
}

// estimateKiroHistoryTokens counts a translated history message as the OpenAI request estimate
// counts the messages it came from: their text, tool calls and results, images and documents,
// and not the wire JSON around them.
func estimateKiroHistoryTokens(msg KiroHistoryMessage) int {
	total := 0
	if user := msg.UserInputMessage; user != nil {
		total += estimateApproxTokens(user.Content)
		for _, img := range user.Images {
			total += estimateImageDataTokens(img.Source.Bytes)
		}
		for _, doc := range user.Documents {
			total += estimateDocumentTokens(doc)
		}
		if ctx := user.UserInputMessageContext; ctx != nil {
			for _, result := range ctx.ToolResults {
				total += estimateApproxTokens(result.ToolUseID)
				for _, content := range result.Content {
					total += estimateApproxTokens(content.Text)
				}
			}
		}
	}
	if assistant := msg.AssistantResponseMessage; assistant != nil {
		total += estimateApproxTokens(assistant.Content)
		for _, use := range assistant.ToolUses {
			total += estimateApproxTokens(use.Name) + estimateJSONTokens(use.Input)
		}
	}
	return total
}

func estimateOpenAIOutputTokens(content, reasoningContent string, toolUses []KiroToolUse) int {
	return estimateClaudeOutputTokens(content, reasoningContent, toolUses)
}
