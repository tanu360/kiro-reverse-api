package config

import "strings"

// GetRefusalFallbackModel is the model that answers a turn the requested one refused, "" for
// none. Off by default: it changes the model and bills a second request.
func GetRefusalFallbackModel() string {
	cfgLock.RLock()
	defer cfgLock.RUnlock()
	if cfg == nil {
		return ""
	}
	return cfg.RefusalFallbackModel
}

func UpdateRefusalFallbackModel(model string) error {
	cfgLock.Lock()
	defer cfgLock.Unlock()
	cfg.RefusalFallbackModel = strings.TrimSpace(model)
	return Save()
}
