// Package main is Muxify's in-app Tailscale node: a tsnet.Server that lives
// inside the app, not a VPN for the whole phone. It is built as a C archive
// (see ../build.sh) and called from TailnetModule.swift.
//
// The SSH library opens its own TCP socket and cannot be handed a tsnet
// net.Conn. So Forward dials the tailnet address first, so that a dial error
// comes back as itself, and then hands the SSH library a one-shot listener on
// 127.0.0.1 that pipes its one connection to the dialled one.
package main

// #include <stdlib.h>
import "C"

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"time"

	"tailscale.com/ipn"
	"tailscale.com/tsnet"
)

var (
	mu  sync.Mutex
	srv *tsnet.Server
	// dir is the state folder of the last start, kept for the next start
	// after a Sign out.
	dir, hostname string
)

// signedInMarker is written the first time the node is Running and removed
// with the state on Sign out. Swift starts the node at launch only when it is
// there: tsnet writes its state file on any start, signed in or not.
const signedInMarker = "signed-in"

func main() {}

func cstr(s string) *C.char { return C.CString(s) }

func errstr(err error) *C.char {
	if err == nil {
		return nil
	}
	return cstr(err.Error())
}

// server returns the running server, starting one in the remembered dir when
// there is none. created says that this call started it.
func server() (s *tsnet.Server, created bool, err error) {
	mu.Lock()
	defer mu.Unlock()
	if srv != nil {
		return srv, false, nil
	}
	if dir == "" {
		return nil, false, errors.New("Tailscale has not been started")
	}
	quiet := func(string, ...any) {}
	s = &tsnet.Server{
		Dir:      dir,
		Hostname: hostname,
		// tsnet logs a great deal, the sign-in URL included. Keep it all
		// out of the device log.
		Logf:     quiet,
		UserLogf: quiet,
	}
	if err := s.Start(); err != nil {
		return nil, false, err
	}
	srv = s
	return s, true, nil
}

//export TailnetStart
func TailnetStart(d, h *C.char) *C.char {
	mu.Lock()
	dir, hostname = C.GoString(d), C.GoString(h)
	mu.Unlock()
	_, _, err := server()
	return errstr(err)
}

type status struct {
	State     string   `json:"state"`
	AuthURL   string   `json:"authUrl,omitempty"`
	Name      string   `json:"name,omitempty"`
	LoginName string   `json:"loginName,omitempty"`
	Tailnet   string   `json:"tailnet,omitempty"`
	IPs       []string `json:"ips,omitempty"`
	Error     string   `json:"error,omitempty"`
}

func markerPath() string {
	mu.Lock()
	defer mu.Unlock()
	return filepath.Join(dir, signedInMarker)
}

func readStatus(ctx context.Context) status {
	mu.Lock()
	s := srv
	mu.Unlock()
	if s == nil {
		return status{State: "Off"}
	}
	lc, err := s.LocalClient()
	if err != nil {
		return status{State: "Off", Error: err.Error()}
	}
	st, err := lc.StatusWithoutPeers(ctx)
	if err != nil {
		return status{State: "Off", Error: err.Error()}
	}
	out := status{State: st.BackendState, AuthURL: st.AuthURL}
	if st.BackendState == ipn.Running.String() {
		if _, err := os.Stat(markerPath()); err != nil {
			os.WriteFile(markerPath(), nil, 0o600)
		}
	}
	if st.CurrentTailnet != nil {
		out.Tailnet = st.CurrentTailnet.Name
	}
	if st.Self != nil {
		out.Name = st.Self.DNSName
		for _, ip := range st.Self.TailscaleIPs {
			out.IPs = append(out.IPs, ip.String())
		}
		if u, ok := st.User[st.Self.UserID]; ok {
			out.LoginName = u.LoginName
		}
	}
	return out
}

//export TailnetStatus
func TailnetStatus() *C.char {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	b, _ := json.Marshal(readStatus(ctx))
	return cstr(string(b))
}

// TailnetLogin makes sure a sign-in URL is coming: it shows up in
// TailnetStatus a moment later. It asks the control server only for a node
// that waits for a sign-in and that this call did not start, because tsnet
// asks by itself on start, and asking a signed-in node forces it to sign in
// again.
//
//export TailnetLogin
func TailnetLogin() *C.char {
	s, created, err := server()
	if err != nil || created {
		return errstr(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if st := readStatus(ctx); st.State != ipn.NeedsLogin.String() || st.AuthURL != "" {
		return nil
	}
	lc, err := s.LocalClient()
	if err != nil {
		return errstr(err)
	}
	return errstr(lc.StartLoginInteractive(ctx))
}

// TailnetLogout logs the node out and deletes its state, so that the next
// start is a fresh node with Muxify's hostname that does not start at launch.
//
//export TailnetLogout
func TailnetLogout() *C.char {
	mu.Lock()
	s, d := srv, dir
	mu.Unlock()
	var err error
	if s != nil {
		if lc, lcErr := s.LocalClient(); lcErr == nil {
			ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
			// Offline, the control server does not hear of it and the node
			// stays in the admin console until it expires. The phone forgets
			// it all the same.
			err = lc.Logout(ctx)
			cancel()
		}
		s.Close()
	}
	mu.Lock()
	srv = nil
	mu.Unlock()
	if d != "" {
		if rmErr := os.RemoveAll(d); rmErr != nil && err == nil {
			err = rmErr
		}
	}
	return errstr(err)
}

// awaitRunning waits for the node to be Running. It gives up early when the
// node waits for a sign-in, which tsnet's own wait does not. A node with a
// good key can pass through NeedsLogin for a moment after its start, so
// NeedsLogin counts only with a sign-in URL or after 2 s.
func awaitRunning(ctx context.Context) error {
	var needsLoginSince time.Time
	for {
		st := readStatus(ctx)
		if st.State != ipn.NeedsLogin.String() {
			needsLoginSince = time.Time{}
		} else if needsLoginSince.IsZero() {
			needsLoginSince = time.Now()
		}
		switch {
		case st.State == ipn.Running.String():
			return nil
		case st.State == ipn.NeedsLogin.String() &&
			(st.AuthURL != "" || time.Since(needsLoginSince) > 2*time.Second):
			return errors.New("sign in to Tailscale in Settings first")
		case st.State == ipn.NeedsMachineAuth.String():
			return errors.New("this device waits for an admin to approve it in the Tailscale admin console")
		case st.State == ipn.Stopped.String():
			return errors.New("Tailscale is stopped on this device")
		}
		select {
		case <-ctx.Done():
			if st.Error != "" {
				return fmt.Errorf("Tailscale is not connected yet: %s", st.Error)
			}
			return fmt.Errorf("Tailscale is not connected yet (%s)", st.State)
		case <-time.After(250 * time.Millisecond):
		}
	}
}

type forwardResult struct {
	Port  int    `json:"port,omitempty"`
	Error string `json:"error,omitempty"`
}

func forward(host string, port int, timeout time.Duration) (int, error) {
	s, _, err := server()
	if err != nil {
		return 0, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	if err := awaitRunning(ctx); err != nil {
		return 0, err
	}
	remote, err := s.Dial(ctx, "tcp", net.JoinHostPort(host, strconv.Itoa(port)))
	if err != nil {
		return 0, fmt.Errorf("could not reach %s:%d over Tailscale: %w", host, port, err)
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		remote.Close()
		return 0, err
	}
	go func() {
		// The SSH library connects right after Forward returns. A listener
		// nobody connects to must not hold the tailnet connection for ever.
		ln.(*net.TCPListener).SetDeadline(time.Now().Add(30 * time.Second))
		local, err := ln.Accept()
		ln.Close() // one connection only
		if err != nil {
			remote.Close()
			return
		}
		pipe(local, remote)
	}()
	return ln.Addr().(*net.TCPAddr).Port, nil
}

func pipe(a, b net.Conn) {
	done := make(chan struct{}, 2)
	cp := func(dst, src net.Conn) {
		io.Copy(dst, src)
		done <- struct{}{}
	}
	go cp(a, b)
	go cp(b, a)
	<-done
	a.Close()
	b.Close()
}

// TailnetForward dials host:port on the tailnet and answers {"port": N}: a
// port on 127.0.0.1 that carries exactly one connection to it. Or {"error"}.
//
//export TailnetForward
func TailnetForward(host *C.char, port, timeoutMs C.int) *C.char {
	p, err := forward(C.GoString(host), int(port), time.Duration(timeoutMs)*time.Millisecond)
	r := forwardResult{Port: p}
	if err != nil {
		r = forwardResult{Error: err.Error()}
	}
	b, _ := json.Marshal(r)
	return cstr(string(b))
}
