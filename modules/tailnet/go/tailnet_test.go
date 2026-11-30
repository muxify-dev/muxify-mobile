package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// A node that never signed in must say so at once, not wait out the dial.
// Talks to Tailscale's control server: skipped with -short.
func TestForwardBeforeSignInSaysSignIn(t *testing.T) {
	if testing.Short() {
		t.Skip("needs the network")
	}
	dir, hostname = t.TempDir(), "muxify-test"
	if _, _, err := server(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { srv.Close(); srv = nil })
	start := time.Now()
	_, err := forward("100.100.1.2", 22, 20*time.Second)
	if err == nil || !strings.Contains(err.Error(), "sign in to Tailscale") {
		t.Fatalf("err = %v", err)
	}
	if time.Since(start) > 15*time.Second {
		t.Fatalf("took %v", time.Since(start))
	}
}

// Sign out forgets the node: no server, no state, so the next launch does
// not start it and the next Sign in is a fresh node with Muxify's hostname.
func TestLogoutForgetsTheNode(t *testing.T) {
	if testing.Short() {
		t.Skip("needs the network")
	}
	dir, hostname = filepath.Join(t.TempDir(), "Tailnet"), "muxify-test"
	if _, _, err := server(); err != nil {
		t.Fatal(err)
	}
	os.WriteFile(markerPath(), nil, 0o600)
	TailnetLogout() // the node never signed in, so Logout itself may complain
	if srv != nil {
		t.Fatal("server still held")
	}
	if _, err := os.Stat(dir); !os.IsNotExist(err) {
		t.Fatalf("state left behind: %v", err)
	}
	if _, created, err := server(); err != nil || !created {
		t.Fatalf("restart: created=%v err=%v", created, err)
	}
	srv.Close()
	srv = nil
}
