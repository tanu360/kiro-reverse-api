package proxy

import (
	"bytes"
	"encoding/json"
	"io"
)

// unmarshalExact is json.Unmarshal for a value that is written out again: a number in an untyped
// field stays as it was written (json.Number). As float64, a 64-bit ID in a tool call's arguments
// lost its last digits.
func unmarshalExact(data []byte, v interface{}) error {
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.UseNumber()
	if dec.Decode(v) == nil {
		if _, err := dec.Token(); err == io.EOF {
			return nil
		}
	}
	//! For its error, which clients see.
	return json.Unmarshal(data, v)
}
