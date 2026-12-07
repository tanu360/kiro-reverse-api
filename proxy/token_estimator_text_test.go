package proxy

import (
	"strings"
	"testing"
)

var approxTokenCases = []struct {
	text string
	want int
}{
	{"", 0},
	{"a", 1},
	{"abcd", 2},
	{"\xff", 1},
	{"日本", 1},
	{"abcde", 2},
	{"hello world", 3},
	{"12345", 3},
	{"{}[]()<>", 6},
	{"héllo wörld", 4},
	{"日本語のテキスト", 6},
	{"\xff\xfeabc\xc3", 3},
	{"iVBORw0KGgoAAAANSUhEUgAAA+/x==", 9},
	{strings.Repeat("func main() { fmt.Println(\"héllo\", 42) }\n", 50), 728},
}

func TestEstimateApproxTokens(t *testing.T) {
	for _, tc := range approxTokenCases {
		if got := estimateApproxTokens(tc.text); got != tc.want {
			t.Errorf("estimateApproxTokens(%q) = %d, want %d", tc.text, got, tc.want)
		}
	}
}

func TestEstimateApproxTokensDoesNotAllocate(t *testing.T) {
	text := strings.Repeat("iVBORw0KGgoAAAANSUhEUgAAA+/x é", 1<<12)
	if allocs := testing.AllocsPerRun(10, func() { estimateApproxTokens(text) }); allocs != 0 {
		t.Fatalf("estimateApproxTokens allocates %v times", allocs)
	}
}
