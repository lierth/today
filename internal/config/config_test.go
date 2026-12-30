package config

import (
	"os"
	"path/filepath"
	"testing"
)

func TestLoadMissingFileIsEmpty(t *testing.T) {
	dir := t.TempDir()
	f, err := Load(dir)
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if f.ListenAddr != "" {
		t.Fatalf("ListenAddr = %q, want empty", f.ListenAddr)
	}
}

func TestSaveThenLoad(t *testing.T) {
	dir := t.TempDir()
	if err := Save(dir, File{ListenAddr: ":8788"}); err != nil {
		t.Fatalf("Save: %v", err)
	}
	f, err := Load(dir)
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if f.ListenAddr != ":8788" {
		t.Fatalf("ListenAddr = %q, want :8788", f.ListenAddr)
	}
	if _, err := os.Stat(Path(dir)); err != nil {
		t.Fatalf("stat %s: %v", Path(dir), err)
	}
	// No temp files survive a successful save.
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 {
		names := []string{}
		for _, e := range entries {
			names = append(names, e.Name())
		}
		t.Fatalf("leftover files: %v", names)
	}
}

func TestSaveCreatesDir(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "Today")
	if err := Save(dir, File{ListenAddr: "18680"}); err != nil {
		t.Fatalf("Save: %v", err)
	}
	if _, err := os.Stat(Path(dir)); err != nil {
		t.Fatalf("stat: %v", err)
	}
}

func TestLoadRejectsBrokenJSON(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(Path(dir), []byte("{"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := Load(dir); err == nil {
		t.Fatal("want error for broken json")
	}
}

func TestModeAndRemoteURLValidation(t *testing.T) {
	if (File{}).EffectiveMode() != ModeLocal {
		t.Fatal("empty mode must default to local")
	}
	if (File{Mode: "REMOTE"}).EffectiveMode() != ModeRemote {
		t.Fatal("remote mode not recognized")
	}
	if m, err := NormalizeMode("remote"); err != nil || m != ModeRemote {
		t.Fatalf("NormalizeMode(remote) = %q, %v", m, err)
	}
	if _, err := NormalizeMode("cloud"); err == nil {
		t.Fatal("expected error for unknown mode")
	}
	u, err := NormalizeRemoteURL("https://today.example.com/")
	if err != nil || u != "https://today.example.com" {
		t.Fatalf("NormalizeRemoteURL = %q, %v", u, err)
	}
	for _, bad := range []string{"", "ftp://example.com", "https://user:pass@example.com", "not-a-url"} {
		if _, err := NormalizeRemoteURL(bad); err == nil {
			t.Fatalf("expected error for bad URL %q", bad)
		}
	}
}

func TestNeedsOnboarding(t *testing.T) {
	dir := t.TempDir()
	missingDB := filepath.Join(dir, "today.db")
	if !NeedsOnboarding(File{}, missingDB) {
		t.Fatal("clean install (empty mode + missing db) must trigger onboarding")
	}
	if NeedsOnboarding(File{Mode: "local"}, missingDB) {
		t.Fatal("explicit local mode must skip onboarding")
	}
	if NeedsOnboarding(File{Mode: " REMOTE "}, missingDB) {
		t.Fatal("explicit remote mode must skip onboarding")
	}
	if NeedsOnboarding(File{}, "") {
		t.Fatal("empty db path must not trigger onboarding")
	}
	if err := os.WriteFile(missingDB, []byte("sqlite"), 0o644); err != nil {
		t.Fatal(err)
	}
	if NeedsOnboarding(File{}, missingDB) {
		t.Fatal("existing today.db must skip onboarding for upgrading users")
	}
}
