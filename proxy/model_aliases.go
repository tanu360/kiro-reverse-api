package proxy

import (
	"kiro-proxy/config"
	"strings"
)

func appendConfiguredModelAliases(models []map[string]interface{}, suffix string) []map[string]interface{} {
	byID := make(map[string]map[string]interface{})
	result := make([]map[string]interface{}, 0, len(models))
	for _, model := range models {
		id, _ := model["id"].(string)
		key := strings.ToLower(id)
		if _, exists := byID[key]; exists {
			continue
		}
		byID[key] = model
		result = append(result, model)
	}
	for _, rule := range config.GetModelMappings() {
		ids := []string{rule.Key}
		if suffix != "" && !strings.HasSuffix(strings.ToLower(rule.Key), strings.ToLower(suffix)) {
			ids = append(ids, rule.Key+suffix)
		}
		for _, id := range ids {
			if strings.TrimSpace(id) == "" {
				continue
			}
			target, _ := ParseModelAndThinking(id, suffix)
			served := byID[strings.ToLower(target)]
			if served == nil {
				//! An alias to a model no listed account serves only fails (404), so it is not advertised.
				continue
			}
			description, _ := served["description"].(string)
			alias := buildModelInfo(id, "", description, "kiro-proxy", entrySupportsImage(served), suffix)
			key := strings.ToLower(id)
			if existing := byID[key]; existing != nil {
				for k, v := range alias {
					existing[k] = v
				}
			} else {
				result = append(result, alias)
				byID[key] = alias
			}
		}
	}
	return result
}
