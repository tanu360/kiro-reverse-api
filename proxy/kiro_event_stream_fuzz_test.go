package proxy

import (
	"bytes"
	"encoding/binary"
	"hash/crc32"
	"io"
	"reflect"
	"testing"
)

// frameChunkReader hands out its data in reads sized by cuts, the way a network body arrives, and
// records the largest buffer a caller asked it to fill: the decoder allocates each frame
// before reading into it, so that is the biggest frame buffer it made.
type frameChunkReader struct {
	data    []byte
	cuts    []byte
	maxRead int
}

func (r *frameChunkReader) Read(p []byte) (int, error) {
	if len(p) > r.maxRead {
		r.maxRead = len(p)
	}
	if len(r.data) == 0 {
		return 0, io.EOF
	}
	n := len(r.data)
	if len(r.cuts) > 0 {
		n = int(r.cuts[0])%32 + 1
		r.cuts = r.cuts[1:]
	}
	n = min(n, len(p), len(r.data))
	copy(p, r.data[:n])
	r.data = r.data[n:]
	return n, nil
}

type decodedKiroStream struct {
	events []kiroStreamEvent
	err    string
}

func decodeKiroEventStream(t *testing.T, data, cuts []byte) decodedKiroStream {
	t.Helper()
	reader := &frameChunkReader{data: data, cuts: cuts}
	source := eventStreamSource(reader)
	var out decodedKiroStream
	//! Every event consumes at least one 16-byte frame, so more events than that is a loop.
	for i := 0; i <= len(data)/16+1; i++ {
		event, err := source()
		if err == io.EOF {
			break
		}
		if err != nil {
			out.err = err.Error()
			break
		}
		out.events = append(out.events, event)
	}
	if reader.maxRead > maxEventStreamMessageSize {
		t.Fatalf("decoder allocated a %d-byte frame, over the %d limit", reader.maxRead, maxEventStreamMessageSize)
	}
	return out
}

func checkKiroEventStreamSplit(t *testing.T, data, cuts []byte) decodedKiroStream {
	t.Helper()
	whole := decodeKiroEventStream(t, data, nil)
	split := decodeKiroEventStream(t, data, cuts)
	if !reflect.DeepEqual(whole, split) {
		t.Fatalf("split decode differs:\nwhole %+v\nsplit %+v", whole, split)
	}
	return whole
}

// rawEventStreamFrame wraps arbitrary header and payload bytes in a frame with correct
// lengths and checksums, so the fuzzer reaches header and payload parsing past the CRCs.
func rawEventStreamFrame(headers, payload []byte) []byte {
	totalLength := 12 + len(headers) + len(payload) + 4
	frame := make([]byte, 12, totalLength)
	binary.BigEndian.PutUint32(frame[0:4], uint32(totalLength))
	binary.BigEndian.PutUint32(frame[4:8], uint32(len(headers)))
	binary.BigEndian.PutUint32(frame[8:12], crc32.ChecksumIEEE(frame[:8]))
	frame = append(frame, headers...)
	frame = append(frame, payload...)
	return binary.BigEndian.AppendUint32(frame, crc32.ChecksumIEEE(frame))
}

func eventStreamStringHeader(name, value string) []byte {
	h := append([]byte{byte(len(name))}, name...)
	h = append(h, 7, byte(len(value)>>8), byte(len(value)))
	return append(h, value...)
}

func eventStreamFuzzFrame(eventType, payload string) []byte {
	headers := append(eventStreamStringHeader(":event-type", eventType), eventStreamStringHeader(":message-type", "event")...)
	return rawEventStreamFrame(headers, []byte(payload))
}

func eventStreamFuzzSeeds() [][]byte {
	text := eventStreamFuzzFrame("assistantResponseEvent", `{"content":"hello"}`)
	reasoning := eventStreamFuzzFrame("reasoningContentEvent", `{"text":"hmm"}`)
	tool := eventStreamFuzzFrame("toolUseEvent", `{"toolUseId":"t1","name":"read","input":"{}","stop":true}`)
	metering := eventStreamFuzzFrame("meteringEvent", `{"usage":0.01}`)
	exception := rawEventStreamFrame(append(eventStreamStringHeader(":message-type", "exception"),
		eventStreamStringHeader(":exception-type", "ValidationException")...), []byte(`{"message":"bad"}`))
	stream := bytes.Join([][]byte{text, reasoning, tool, metering}, nil)
	return [][]byte{
		nil,
		text,
		stream,
		append(append([]byte{}, text...), exception...),
		stream[:len(stream)-3],
		{0, 0, 0, 16, 0, 0, 0, 0, 0, 0, 0, 0},
		{0xff, 0xff, 0xff, 0xff, 0, 0, 0, 0, 0, 0, 0, 0},
	}
}

func FuzzKiroEventStreamDecode(f *testing.F) {
	for _, seed := range eventStreamFuzzSeeds() {
		f.Add(seed, []byte{1, 5, 11, 0, 31})
	}
	f.Fuzz(func(t *testing.T, data, cuts []byte) {
		checkKiroEventStreamSplit(t, data, cuts)
	})
}

func FuzzKiroEventStreamFrame(f *testing.F) {
	stringHeader := eventStreamStringHeader
	event := append(stringHeader(":event-type", "assistantResponseEvent"), stringHeader(":message-type", "event")...)
	f.Add(event, []byte(`{"content":"hi"}`), []byte{3, 7})
	f.Add(event, []byte(`{"content":`), []byte{})
	f.Add(append(stringHeader(":message-type", "error"), stringHeader(":error-code", "Throttled")...), []byte(`{"message":"slow"}`), []byte{1})
	f.Add(stringHeader(":event-type", "meteringEvent"), []byte(`not json`), []byte{2})
	f.Add([]byte{4, 'n', 'a', 'm', 'e', 6, 0, 2, 'h', 'i', 1, 'b', 0, 1, 'i', 4, 0, 0, 0, 1}, []byte(`{}`), []byte{9})
	f.Add([]byte{1, 'x', 9}, []byte{}, []byte{})
	f.Fuzz(func(t *testing.T, headers, payload, cuts []byte) {
		frame := rawEventStreamFrame(headers, payload)
		//! A second copy checks the decoder resumes on the next frame boundary.
		got := checkKiroEventStreamSplit(t, append(append([]byte{}, frame...), frame...), cuts)
		if got.err == "" && len(got.events) > 2 {
			t.Fatalf("two frames decoded into %d events", len(got.events))
		}
	})
}
