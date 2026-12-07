package proxy

import (
	"encoding/base64"
	"runtime"
	"strings"
	"testing"
)

// A document's base64 is checked as base64.StdEncoding.DecodeString checks it, line breaks
// allowed, padding only at the end, including padding that falls where a streaming decoder
// starts a new chunk.
func TestDocumentBase64CheckMatchesDecodeString(t *testing.T) {
	quanta := func(n int) string { return strings.Repeat("QUFB", n) }
	cases := []string{
		"", quanta(1), "QQ==", "QUE=", "QQ==\r\n", "QU\nFB", quanta(255) + "\r\n" + quanta(1),
		"QQ", "QUFB=", "Q===", "QQ==QUFB", "QU-_", "QU FB", "QQ=\n=",
		quanta(255) + "QQ==" + quanta(1),
		quanta(1023) + "QQ==" + quanta(1),
		quanta(1535) + "QQ==" + quanta(300),
		quanta(2047) + "QQ==" + quanta(300),
		quanta(2047) + "QQ==",
	}
	for _, data := range cases {
		_, err := base64.StdEncoding.DecodeString(data)
		if got := validStdBase64(data); got != (err == nil) {
			label := data
			if len(label) > 24 {
				label = label[:12] + "..." + label[len(label)-12:]
			}
			t.Errorf("%q (%d chars): checked %v, DecodeString err %v", label, len(data), got, err)
		}
	}
}

// Reading a document checks its base64 without decoding it: the decoded file was never used,
// and three passes a request held three copies of it.
func TestDocumentReadDoesNotDecodeTheFile(t *testing.T) {
	block := cacheDocumentBlock("application/pdf", seededPDF(3<<20, 1))
	if kiroDocumentFromBlock(block) == nil {
		t.Fatal("the PDF was not read")
	}
	var before, after runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&before)
	kiroDocumentFromBlock(block)
	runtime.ReadMemStats(&after)
	if allocated := after.TotalAlloc - before.TotalAlloc; allocated > 64<<10 {
		t.Errorf("reading a 3 MiB PDF allocated %d bytes, want under 64 KiB", allocated)
	}
}
