package proxy

import (
	"encoding/base64"
	"math/rand"
	"regexp"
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
		{"data:image/JPEG;base64,QUFB", "jpeg", "QUFB"},
		{"data:image/JPG;base64,QUFB", "jpeg", "QUFB"},
		{"data:image/png;base64,\tQUFB", "", ""},
		{"data:image/png;base64 ,QUFB", "", ""},
		{"data:image/png;base64 , QUFB", "", ""},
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

var oldImageDataURLPattern = regexp.MustCompile(`^data:image/([a-zA-Z0-9+.-]+)(;[a-zA-Z0-9=._:+-]+)*;base64,(.+)$`)

// oldParseDataURL is parseDataURL as it was when the whole URL, payload
// included, went through one pattern.
func oldParseDataURL(url string) *KiroImage {
	cleaned := strings.TrimSpace(strings.ReplaceAll(strings.ReplaceAll(url, "\n", ""), "\r", ""))
	if strings.Contains(cleaned, "[Image") {
		return nil
	}
	matches := oldImageDataURLPattern.FindStringSubmatch(cleaned)
	if len(matches) == 4 {
		return parseBase64Image(matches[3], matches[1])
	}
	if len(matches) != 3 {
		return nil
	}

	return parseBase64Image(matches[2], matches[1])
}

// checkParseDataURL fails when parseDataURL and oldParseDataURL disagree about url.
func checkParseDataURL(t *testing.T, url string) {
	t.Helper()
	got, want := parseDataURL(url), oldParseDataURL(url)
	if (got == nil) != (want == nil) || got != nil && (got.Format != want.Format || got.Source.Bytes != want.Source.Bytes) {
		t.Fatalf("parseDataURL(%q) = %+v, the old pattern gives %+v", url, got, want)
	}
}

var dataURLCases = []string{
	"", "data:", "data:image/", "data:image/png", "data:image/png;base64", "data:image/png;base64,",
	"data:image/png;base64,QUFB", "data:image/png,QUFB", "data:image/png;base64;base64,QUFB",
	"data:image/png;charset=utf-8;base64,QUFB", "data:image/svg+xml;name=a.b_c:d-e=f;base64,QUFB",
	"data:image/png;;base64,QUFB", "data:image/;base64,QUFB", "data:image/png;base64,QUFB,QUFB",
	"data:image/png;base64,,QUFB", "data:image/png,;base64,QUFB", "data:image/png;a,b;base64,QUFB",
	"DATA:image/png;base64,QUFB", "data:IMAGE/png;base64,QUFB", "data:image/PNG;BASE64,QUFB", "data:image/PNG;base64,QUFB",
	"data:image/jpg;base64,QUFB", "data:image/png;base64, QUFB", "data:image/png;base64,QUFB ", " data:image/png;base64,QUFB\t",
	"data:image/JPEG;base64,QUFB", "data:image/JPG;base64,QUFB", "data:image/Jpeg;base64,QUFB", "data:image/JPEG;BASE64,QUFB",
	"data:image/png;base64 ,QUFB", "data:image/png;base64 , QUFB", "data:image/png;base64\t,QUFB", "data:image/png;base64,\tQUFB",
	"data:image/JPEG;base64 , QUFB", "data:image/png;base64 ,\nQUFB", "data:image/png;base64\n ,QUFB",
	"data:image/png ;base64,QUFB", "data:image/png; base64,QUFB", "data :image/png;base64,QUFB",
	"data:image/png;base64,QU\nFB", "data:image/png;base64,QU\r\nFB\r\n", "data:image/png;ba\nse64,QUFB", "da\rta:image/png;base64,QUFB",
	"\ndata:image/png;base64,QUFB\n", "data:image/png;base64,\n", "data:image/png;base64,\r\n\r\n",
	"data:image/pñg;base64,QUFB", "data:image/png;base64,QUFBé", "data:image/png;base64,QUFB\xff", "data:image/png;x=\xff;base64,QUFB",
	"data:image/png;base64,QUFB ", "data:image/png;base64,\x00QUFB", " data:image/png;base64,QUFB ",
	"data:image/png;base64,[Image #1]", "[Image #1]", "data:application/pdf;base64,QUFB", "https://example.com/a.png",
	"xdata:image/png;base64,QUFB", "data:image/png;base64,QUFB\ndata:image/png;base64,QUFB",
}

func TestParseDataURLMatchesOldPattern(t *testing.T) {
	for _, url := range dataURLCases {
		checkParseDataURL(t, url)
	}
	data := seededPNG(t, 300, 250, 1)
	for _, url := range []string{
		openAIDataURL("image/png", data),
		openAIDataURL("image/png", strings.Join(strings.SplitAfter(data, "Q"), "\r\n")),
		openAIDataURL("image/png", data[:len(data)/2]+","+data[len(data)/2:]),
		openAIDataURL("image/png", data[:len(data)/2]+" "+data[len(data)/2:]),
	} {
		checkParseDataURL(t, url)
	}
}

// FuzzParseDataURL runs each input as it is and as the header, the parameters
// and the payload of an image data URL.
func FuzzParseDataURL(f *testing.F) {
	for _, url := range dataURLCases {
		f.Add(url)
	}
	f.Fuzz(func(t *testing.T, s string) {
		for _, url := range []string{
			s,
			"data:image/" + s,
			"data:image/png" + s + ";base64,QUFB",
			"data:image/png;base64," + s,
			"data:image/png;base64,QUFB" + s,
		} {
			checkParseDataURL(t, url)
		}
	})
}
