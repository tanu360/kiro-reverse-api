package config

import "strings"

// Notes, tags and the credit limit are the operator's, so neither a repeat login nor a duplicate
// merge loses them.

// hasAccountMetadata reports whether an account carries notes, tags or a credit limit.
func hasAccountMetadata(account Account) bool {
	return strings.TrimSpace(account.Notes) != "" || len(account.Tags) > 0 || account.CreditLimit > 0
}

// absorbIncomingMetadata adds a repeat login's or import's tags after the stored ones and fills
// empty notes and a missing credit limit. The stored ones win, so importing one file twice never
// doubles the notes or undoes a changed limit.
func absorbIncomingMetadata(dst *Account, src Account) {
	if strings.TrimSpace(dst.Notes) == "" {
		dst.Notes = NormalizeAccountNotes(src.Notes)
	}
	dst.Tags = joinAccountTags(dst.Tags, src.Tags)
	fillCreditLimit(dst, src)
}

// absorbDonorMetadata keeps a merged-away copy's notes after the keeper's (a text already there
// is not repeated) and its tags after the keeper's, within the usual limits. The keeper takes its
// credit limit when it has none, so a merge never lifts a cap unseen.
func absorbDonorMetadata(keeper *Account, donor Account) {
	notes := strings.TrimSpace(donor.Notes)
	switch {
	case notes == "" || strings.Contains(keeper.Notes, notes):
	case strings.TrimSpace(keeper.Notes) == "":
		keeper.Notes = NormalizeAccountNotes(notes)
	default:
		keeper.Notes = NormalizeAccountNotes(keeper.Notes + "\n\n" + notes)
	}
	keeper.Tags = joinAccountTags(keeper.Tags, donor.Tags)
	fillCreditLimit(keeper, donor)
}

func fillCreditLimit(dst *Account, src Account) {
	if dst.CreditLimit <= 0 {
		dst.CreditLimit = src.CreditLimit
	}
}

// joinAccountTags is first then second, normalized: case-insensitive duplicates and anything past
// MaxAccountTags drop out. Neither input is modified.
func joinAccountTags(first, second []string) []string {
	joined := make([]string, 0, len(first)+len(second))
	joined = append(append(joined, first...), second...)
	return NormalizeAccountTags(joined)
}
