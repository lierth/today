// Command today is the macOS menu-bar app: it starts the local server and
// then hands the main thread to the native event loop.
package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"os"
	"os/signal"
	"syscall"

	"today/internal/app"
	"today/internal/config"
	"today/internal/host"
)

func main() {
	addr := flag.String("addr", "", "listen address (default: config.json, then "+app.DefaultAddr+")")
	db := flag.String("db", "", "database path")
	dev := flag.Bool("dev", false, "development mode: insecure cookies allowed")
	version := flag.Bool("version", false, "print the version and exit")
	flag.Parse()
	if *version {
		fmt.Println(host.AppVersion())
		return
	}
	// mygo generate: register the bindings and let App.Run write mygo.ts.
	// Nothing is booted, so generating never opens the database.
	if os.Getenv("MYGO_GENERATE") != "" {
		if err := host.GenerateOnly(); err != nil {
			fmt.Fprintln(os.Stderr, "today:", err)
			os.Exit(1)
		}
		return
	}
	if !host.Claim(*addr) {
		return
	}
	logger := log.New(os.Stderr, "", log.LstdFlags)
	paths, _ := app.PathsFor(*db, logger)
	bootCfg, err := config.Load(paths.Root)
	if err != nil {
		logger.Printf("today: config: %v", err)
	}
	if config.NeedsOnboarding(bootCfg, paths.DB) {
		logger.Printf("today: first launch detected, starting onboarding")
		h := host.NewOnboarding(paths.Root, *dev, logger)
		if err := h.Run(); err != nil {
			logger.Fatalf("today: %v", err)
		}
		return
	}
	if bootCfg.EffectiveMode() == config.ModeRemote && bootCfg.RemoteURL != "" {
		logger.Printf("today: starting in remote mode (%s)", bootCfg.RemoteURL)
		h := host.NewRemote(bootCfg.RemoteURL, paths.Root, *dev, logger)
		if err := h.Run(); err != nil {
			logger.Fatalf("today: %v", err)
		}
		return
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	a, _, err := app.Boot(ctx, app.Config{Addr: *addr, DBPath: *db, Dev: *dev, Logger: logger, FallbackPort: true})
	if err != nil {
		logger.Fatalf("today: %v", err)
	}
	defer a.Close()

	h := host.New(a.Server, *dev, logger)
	h.SetDataDir(paths.Root)
	h.SetShutdown(a.Close)
	if err := h.Run(); err != nil {
		logger.Fatalf("today: %v", err)
	}
}
