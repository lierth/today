// Clipboard wipe helper kept without any OS keychain dependency.
package host

// clipboardClearDue is the pure half of the 60 s clipboard wipe: it says
// whether the clipboard still holds exactly what we put there. A person who
// copied something else in the meantime must keep it.
func clipboardClearDue(current, copied string) bool {
	return copied != "" && current == copied
}
