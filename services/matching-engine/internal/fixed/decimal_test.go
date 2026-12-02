package fixed

import "testing"

func TestParseEdgeCases(t *testing.T) {
	validCases := []struct {
		input string
		want  string
	}{
		{".5", "0.500000000000000000"},
		{"-.5", "-0.500000000000000000"},
		{"5.", "5.000000000000000000"},
		{"0", "0.000000000000000000"},
		{"123.456", "123.456000000000000000"},
	}

	for _, tc := range validCases {
		got, err := Parse(tc.input)
		if err != nil {
			t.Fatalf("Parse(%q) unexpected error: %v", tc.input, err)
		}
		if got.String() != tc.want {
			t.Fatalf("Parse(%q) = %s, want %s", tc.input, got.String(), tc.want)
		}
	}

	invalidCases := []string{"", "-", ".", "-.", "1.-5", "1.+5", "1.2.3", "abc", "+1"}
	for _, input := range invalidCases {
		if _, err := Parse(input); err == nil {
			t.Fatalf("Parse(%q) expected error, got nil", input)
		}
	}
}
