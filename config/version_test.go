package config

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
	"unicode/utf8"
)

// version.json is the update manifest the admin UI fetches from the main branch,
// while Version is compiled into the binary the operator runs. The UI compares
// one against the other, so a bump that touches only the manifest makes every
// running instance report an update that does not exist. Keep them equal here so
// the drift cannot reach main.
func TestVersionMatchesUpdateManifest(t *testing.T) {
	raw, err := os.ReadFile("../version.json")
	if err != nil {
		t.Fatalf("read version.json: %v", err)
	}

	var manifest struct {
		Version      string            `json:"version"`
		Changelog    string            `json:"changelog"`
		Translations map[string]string `json:"translations"`
		Download     string            `json:"download"`
	}
	if err := json.Unmarshal(raw, &manifest); err != nil {
		t.Fatalf("parse version.json: %v", err)
	}

	if manifest.Version != Version {
		t.Fatalf("version.json says %q but config.Version is %q; every client running this build would be told to update",
			manifest.Version, Version)
	}
	if manifest.Changelog == "" {
		t.Error("version.json has no changelog; the update modal would render empty")
	}
	if manifest.Download == "" {
		t.Error("version.json has no download URL; the update modal would offer nowhere to go")
	}

	english := strings.Split(manifest.Changelog, "\n")
	checkNoteLength(t, "en", english)
	for _, lang := range []string{"zh", "ja", "vi", "pt-BR"} {
		notes := strings.Split(manifest.Translations[lang], "\n")
		checkNoteLength(t, lang, notes)
		if len(notes) != len(english) {
			t.Errorf("the %s changelog has %d lines, the English one %d", lang, len(notes), len(english))
			continue
		}
		for i := range notes {
			if marker(notes[i]) != marker(english[i]) {
				t.Errorf("line %d of the %s changelog starts with %q, the English one with %q", i+1, lang, marker(notes[i]), marker(english[i]))
			}
		}
	}
}

const maxNoteLength = 100

func checkNoteLength(t *testing.T, lang string, notes []string) {
	t.Helper()
	for _, note := range notes {
		if n := utf8.RuneCountInString(note); n == 0 || n > maxNoteLength {
			t.Errorf("a line of the %s changelog has %d characters, want 1 to %d: %q", lang, n, maxNoteLength, note)
		}
	}
}

func marker(note string) string {
	emoji, _, _ := strings.Cut(note, " ")
	return emoji
}
