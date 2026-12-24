//go:build novpn

// SPDX-License-Identifier: GPL-3.0-only
// lantern-proxy starts Lantern's Radiance backend as an unprivileged,
// loopback-only proxy. It is intentionally built only with the novpn tag:
// it must not create a TUN device or change system-wide routes.
package main

import (
    "context"
    "flag"
    "fmt"
    "os"
    "os/signal"
    "path/filepath"
    "syscall"
    "time"

    "github.com/getlantern/radiance/backend"
    "github.com/getlantern/radiance/vpn"
)

const listenAddress = "127.0.0.1:18765"

func stateDir(path string) (string, error) {
    if !filepath.IsAbs(path) || filepath.Clean(path) != path {
        return "", fmt.Errorf("state path must be an absolute clean path")
    }
    info, err := os.Lstat(path)
    if os.IsNotExist(err) {
        if err := os.Mkdir(path, 0700); err != nil { return "", err }
        info, err = os.Lstat(path)
    }
    if err != nil { return "", err }
    st, ok := info.Sys().(*syscall.Stat_t)
    if !ok || int(st.Uid) != os.Geteuid() || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 || info.Mode().Perm()&0077 != 0 {
        return "", fmt.Errorf("state directory must be private, owned, and not a symlink")
    }
    resolved, err := filepath.EvalSymlinks(path)
    if err != nil || resolved != path { return "", fmt.Errorf("unsafe state path") }
    return path, nil
}

func run() error {
    state := flag.String("state", "", "absolute path to a private state directory")
    flag.Parse()
    if flag.NArg() != 0 { return fmt.Errorf("unexpected arguments") }
    path, err := stateDir(*state)
    if err != nil { return err }
    // Override, rather than trust, the inherited value: the proxy must never
    // listen on a public interface. No root privileges or IPC daemon are used.
    if err := os.Setenv("RADIANCE_SOCKS_ADDRESS", listenAddress); err != nil { return err }
    if err := os.Setenv("RADIANCE_DISABLE_STDOUT_LOG", "true"); err != nil { return err }
    ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
    defer stop()
    client, err := backend.NewLocalBackend(ctx, backend.Options{DataDir: path, LogDir: path, LogLevel: "error", TelemetryConsent: false})
    if err != nil { return fmt.Errorf("backend initialization failed") }
    defer client.Close()
    user, err := client.UserData()
    if err != nil { return fmt.Errorf("user state unavailable") }
    if user == nil {
        if _, err := client.NewUser(ctx); err != nil { return fmt.Errorf("anonymous registration failed") }
    }
    client.Start()
    for ctx.Err() == nil {
        if err := client.ConnectVPN(ctx, vpn.AutoSelectTag); err == nil {
            fmt.Println("proxy_connection_started")
            <-ctx.Done()
            return nil
        }
        fmt.Println("proxy_connection_retry")
        select {
        case <-ctx.Done(): return nil
        case <-time.After(5 * time.Second):
        }
    }
    return nil
}

func main() {
    if err := run(); err != nil {
        // Do not expose upstream error details or state paths.
        fmt.Fprintln(os.Stderr, "proxy_start_failed")
        os.Exit(1)
    }
}
