package proxy

import (
	"encoding/base64"
	"math/rand"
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
		"\r\n", "====", "QR==", "QUF+/A==", "QQ\r\n==",
		quanta(255) + "QQ==" + "====",
		quanta(255) + "QQ==\r\n" + quanta(1),
	}
	//! Random strings over the alphabet, padding, line breaks and a few strays, many of them
	//! cut to whole quanta or padded so that valid ones are common.
	r := rand.New(rand.NewSource(1))
	const common, rare = "ABCQUFBabz09+/", "=\r\n-_ ."
	for i := 0; i < 20000; i++ {
		b := make([]byte, r.Intn(40))
		if r.Intn(4) == 0 {
			b = make([]byte, 1000+r.Intn(3200))
		}
		for j := range b {
			if r.Intn(100) == 0 {
				b[j] = rare[r.Intn(len(rare))]
			} else {
				b[j] = common[r.Intn(len(common))]
			}
		}
		data := string(b)
		switch r.Intn(3) {
		case 0:
			data = data[:len(data)/4*4]
		case 1:
			data = data[:len(data)/4*4] + []string{"QQ==", "QUE=", "QQ=\n="}[r.Intn(3)]
		}
		cases = append(cases, data)
	}
	valid := 0
	for _, data := range cases {
		_, err := base64.StdEncoding.DecodeString(data)
		if err == nil {
			valid++
		}
		if got := validStdBase64(data); got != (err == nil) {
			label := data
			if len(label) > 24 {
				label = label[:12] + "..." + label[len(label)-12:]
			}
			t.Errorf("%q (%d chars): checked %v, DecodeString err %v", label, len(data), got, err)
		}
	}
	if valid < len(cases)/4 {
		t.Fatalf("only %d of %d cases decode; the comparison checks too few valid ones", valid, len(cases))
	}
}

// The check scans the base64 in place, as the image check does: it allocates nothing.
func TestDocumentBase64CheckAllocatesNothing(t *testing.T) {
	data := seededPDF(64<<10, 1)
	if allocs := testing.AllocsPerRun(10, func() { validStdBase64(data) }); allocs != 0 {
		t.Errorf("checking 64 KiB of base64 allocated %v times, want 0", allocs)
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
