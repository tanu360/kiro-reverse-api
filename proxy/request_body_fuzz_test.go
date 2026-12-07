package proxy

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http/httptest"
	"strings"
	"testing"
)

func FuzzDecompressRequestBody(f *testing.F) {
	for _, seed := range []struct {
		encoding string
		plain    []byte
		encode   bool
		mode     byte
	}{
		{"", []byte(`{"model":"x"}`), false, 0},
		{"gzip", []byte(`{"model":"x"}`), true, 0},
		{"x-gzip", []byte("hello"), true, 0},
		{"deflate", []byte("hello"), true, 0},
		{"zstd", []byte("hello"), true, 0},
		{"deflate, GZip", []byte("stacked"), true, 0},
		{"zstd,gzip,deflate", []byte("three layers"), true, 0},
		{"identity,identity,identity,identity", []byte("too many"), false, 0},
		{"br", []byte("unsupported"), false, 0},
		{"gzip", []byte("not gzip at all"), false, 0},
		{"zstd", []byte{0x28, 0xb5, 0x2f, 0xfd, 0xff, 0xff, 0xff, 0xff}, false, 0},
		{"gzip", []byte("cancelled while the slots are full"), true, 1},
		{"gzip", []byte("x"), true, 2},
		{"zstd", nil, true, 2},
		{"deflate", nil, true, 4},
	} {
		f.Add(seed.encoding, seed.plain, seed.encode, seed.mode)
	}
	f.Fuzz(func(t *testing.T, encoding string, data []byte, encode bool, mode byte) {
		//! Modes 2 and 4 stretch data to one byte over, or exactly at, the limit: a small
		//! compressed body that expands to the cap. Exact values keep these slow runs rare.
		switch mode {
		case 2, 4:
			size := int(maxRequestBodyBytes)
			if mode == 2 {
				size++
			}
			if len(data) == 0 {
				data = []byte{0}
			}
			data = bytes.Repeat(data, size/len(data)+1)[:size]
		}
		body := data
		if encode {
			for _, codec := range strings.Split(strings.ToLower(encoding), ",") {
				body = encodeBody(t, strings.TrimSpace(codec), body)
			}
		}
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		req := httptest.NewRequest("POST", "/", bytes.NewReader(body)).WithContext(ctx)
		req.Header.Set("Content-Encoding", encoding)

		//! With every slot taken and the client gone, a compressed body must give up, not wait.
		saturated := mode&1 == 1
		if saturated {
			for i := 0; i < cap(requestBodySlots); i++ {
				requestBodySlots <- struct{}{}
			}
			cancel()
		}
		err := decompressRequestBody(req)
		if saturated {
			for i := 0; i < cap(requestBodySlots); i++ {
				<-requestBodySlots
			}
		}
		if n := len(requestBodySlots); n != 0 {
			t.Fatalf("%d decompression slots still held after return", n)
		}
		if err != nil {
			if encode && !saturated && len(data) <= int(maxRequestBodyBytes) && validRequestEncodings(encoding) {
				t.Fatalf("encoded %d-byte body with %q failed: %v", len(data), encoding, err)
			}
			if encode && len(data) > int(maxRequestBodyBytes) && validRequestEncodings(encoding) && !errors.Is(err, errRequestBodyTooLarge) && !saturated {
				t.Fatalf("oversized body failed with %v, want the size limit", err)
			}
			return
		}
		got, readErr := io.ReadAll(req.Body)
		if readErr != nil {
			t.Fatal(readErr)
		}
		if int64(len(got)) > maxRequestBodyBytes {
			t.Fatalf("decoded body is %d bytes, over the %d limit", len(got), maxRequestBodyBytes)
		}
		if req.ContentLength != int64(len(got)) {
			t.Fatalf("ContentLength %d for a %d-byte body", req.ContentLength, len(got))
		}
		if req.Header.Get("Content-Encoding") != "" {
			t.Fatalf("Content-Encoding %q left on a decoded body", req.Header.Get("Content-Encoding"))
		}
		if encode && !bytes.Equal(got, data) {
			t.Fatalf("round trip through %q changed the body", encoding)
		}
		if saturated && hasCompressionLayer(strings.Split(strings.ToLower(encoding), ",")) {
			t.Fatalf("compressed body decoded with every slot taken and the request cancelled")
		}
	})
}

// validRequestEncodings mirrors the header rule: at most three layers, each a known coding.
func validRequestEncodings(header string) bool {
	layers := strings.Split(strings.ToLower(header), ",")
	if len(layers) > 3 {
		return false
	}
	for _, layer := range layers {
		switch strings.TrimSpace(layer) {
		case "", "identity", "gzip", "x-gzip", "deflate", "zstd":
		default:
			return false
		}
	}
	return true
}
