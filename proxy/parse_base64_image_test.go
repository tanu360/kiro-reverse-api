package proxy

import (
	"encoding/base64"
	"math/rand"
	"strings"
	"testing"
)

// checkValidBase64 fails when validBase64 and the decoder disagree about s.
func checkValidBase64(t *testing.T, s string) {
	t.Helper()
	_, err := decodeBase64Any(s)
	if got := validBase64(s); got != (err == nil) {
		t.Fatalf("validBase64(%q) = %v, decoder error = %v", s, got, err)
	}
	if got := parseBase64Image(s, "png") != nil; got != (err == nil) {
		t.Fatalf("parseBase64Image(%q) accepted = %v, decoder error = %v", s, got, err)
	}
}

func TestValidBase64MatchesDecoder(t *testing.T) {
	raw := []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\xfb\xff\xfe screenshot bytes")
	for n := 0; n <= len(raw); n++ {
		for _, enc := range []*base64.Encoding{base64.StdEncoding, base64.RawStdEncoding, base64.URLEncoding, base64.RawURLEncoding} {
			checkValidBase64(t, enc.EncodeToString(raw[:n]))
		}
	}
	for _, s := range []string{
		"", "Q", "QQ", "QUE", "QUFB", "QQ==", "QUE=", "QQ=", "Q===", "====", "=", "==",
		"QQ==QUFB", "QUE=QUFB", "QUFBQQ==QQ==", "QUFB=", "QUFBQ=", "QQ===",
		"QQ=\n=", "QQ\r\n==", "QUFB\r\nQUFB", "QUFB\nQQ", "\n", "\r\n\r\n", "QUFB\n\n==", "QUE=\n",
		"QUFB QUFB", " QUFB", "QUFB\t", "QU+B", "QU-B", "QU/_", "Q+-A", "QU_B==", "QUFB+",
		"QUFBé", "é", "\x00QUF", "data:image/png;base64,QUFB",
	} {
		checkValidBase64(t, s)
	}
}

// Every string up to six characters over an alphabet that mixes data, both
// alphabets' symbols, padding, line breaks, a space and a non-ASCII byte.
func TestValidBase64MatchesDecoderExhaustively(t *testing.T) {
	symbols := []byte{'A', 'Q', '+', '_', '=', '\n', '\r', ' ', 0xc3}
	var walk func(prefix []byte, left int)
	walk = func(prefix []byte, left int) {
		checkValidBase64(t, string(prefix))
		if left == 0 {
			return
		}
		for _, c := range symbols {
			walk(append(prefix, c), left-1)
		}
	}
	walk(nil, 6)

	// Two quanta, for padding and line breaks between them.
	symbols = []byte{'A', '/', '=', '\n'}
	walk(nil, 9)
}

func TestValidBase64MatchesDecoderOnDamagedImages(t *testing.T) {
	rng := rand.New(rand.NewSource(1))
	encodings := []*base64.Encoding{base64.StdEncoding, base64.RawStdEncoding, base64.URLEncoding, base64.RawURLEncoding}
	damage := []string{"=", "==", "\n", "\r\n", " ", "+", "-", "/", "_", "é", "A"}
	for i := 0; i < 20000; i++ {
		raw := make([]byte, rng.Intn(64))
		rng.Read(raw)
		s := encodings[rng.Intn(len(encodings))].EncodeToString(raw)
		for edits := rng.Intn(3); edits > 0; edits-- {
			at := rng.Intn(len(s) + 1)
			switch rng.Intn(3) {
			case 0:
				s = s[:at] + damage[rng.Intn(len(damage))] + s[at:]
			case 1:
				s = s[:at]
			default:
				if at < len(s) {
					s = s[:at] + s[at+1:]
				}
			}
		}
		checkValidBase64(t, s)
	}
}

func TestValidBase64AcceptsScreenshots(t *testing.T) {
	data := seededPNG(t, 300, 250, 1)
	raw, err := base64.StdEncoding.DecodeString(data)
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range []string{
		data,
		base64.RawStdEncoding.EncodeToString(raw),
		base64.URLEncoding.EncodeToString(raw),
		base64.RawURLEncoding.EncodeToString(raw),
		strings.Join(strings.SplitAfter(data, "Q"), "\r\n"),
		data[:len(data)/2] + "=" + data[len(data)/2:],
		data[:len(data)/2] + " " + data[len(data)/2:],
		data[:len(data)/2] + "-" + data[len(data)/2+1:],
	} {
		checkValidBase64(t, s)
	}
}

func FuzzValidBase64(f *testing.F) {
	for _, s := range []string{"", "QQ==", "QUE=", "QUFB", "QQ==QUFB", "QQ=\n=", "QU-B", "QU+B", "QU+-", "QUFB QUFB", "é"} {
		f.Add(s)
	}
	f.Fuzz(func(t *testing.T, s string) {
		checkValidBase64(t, s)
	})
}

func TestParseDataURL(t *testing.T) {
	cases := []struct {
		url, format, data string
	}{
		{"data:image/png;base64,QUFB", "png", "QUFB"},
		{"data:image/jpg;base64,QUFB", "jpeg", "QUFB"},
		{"data:image/svg+xml;charset=utf-8;base64,QUFB", "svg+xml", "QUFB"},
		{" data:image/webp;base64,QU\r\nFB\n ", "webp", "QUFB"},
		{"data:image/png;base64,QUFB,QUFB", "", ""},
		{"data:image/png;base64,", "", ""},
		{"data:image/png,QUFB", "", ""},
		{"data:application/pdf;base64,QUFB", "", ""},
		{"data:image/png;base64,QU FB", "", ""},
		{"[Image #1] data:image/png;base64,QUFB", "", ""},
		{"https://example.com/a.png", "", ""},
	}
	for _, tc := range cases {
		img := parseDataURL(tc.url)
		if tc.format == "" {
			if img != nil {
				t.Errorf("parseDataURL(%q) = %+v, want nil", tc.url, img)
			}
			continue
		}
		if img == nil || img.Format != tc.format || img.Source.Bytes != tc.data {
			t.Errorf("parseDataURL(%q) = %+v, want %s %q", tc.url, img, tc.format, tc.data)
		}
	}
	if allocs := testing.AllocsPerRun(20, func() { parseDataURL("data:image/png;base64,QUFB") }); allocs > 10 {
		t.Errorf("parseDataURL allocates %v times a call; is it compiling its pattern?", allocs)
	}
}
