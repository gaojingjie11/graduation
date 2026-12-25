package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/spf13/viper"
	data "ruitong-new-service/service/thesis"

	"ruitong-new-service/router/thesis"
)

func main() {
	publish := flag.Bool("publish-knowledge", false, "encrypt the handbook JSON from stdin and atomically publish the catalog")
	handbook := flag.String("seed-phase1b", "", "seed the fixed vault slice from this L2 handbook and exit")
	evaluation := flag.String("evaluation-scheme", "", "isolated benchmark scheme")
	evalState := flag.String("evaluation-state", "", "absolute benchmark credential directory")
	evalReader := flag.Int("evaluation-reader", 0, "loopback benchmark reader port")
	evalSigner := flag.Int("evaluation-signer", 0, "loopback benchmark signer port")
	port := flag.Int("port", 8092, "loopback server port")
	flag.Parse()
	if *port < 1024 || *port > 65535 || (*evaluation != "" && *port == 8092) {
		log.Fatal("invalid loopback port")
	}
	dsn := os.Getenv("THESIS_PG_DSN")
	if !*publish && *handbook == "" && dsn == "" {
		cfg := viper.New()
		cfg.SetConfigFile("config/accounts.local.yaml")
		if err := cfg.ReadInConfig(); err != nil {
			log.Fatal("read local account database configuration failed")
		}
		dsn = cfg.GetString("postgres.dsn")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	vault, err := data.OpenVault(ctx)
	if err != nil {
		log.Fatal("initialize Phase 1B vault configuration failed")
	}
	defer func() {
		if err := vault.Close(context.Background()); err != nil {
			log.Print("close vault connection failed")
		}
	}()
	if *publish {
		if *handbook != "" || *evaluation != "" {
			log.Fatal("publish separately from benchmark or seed")
		}
		publishCtx, stop := context.WithTimeout(context.Background(), 3*time.Minute)
		defer stop()
		count, err := vault.PublishManuals(publishCtx, os.Stdin)
		if err != nil {
			log.Fatalf("publish manuals: %v", err)
		}
		log.Printf("published %d encrypted chapters", count)
		return
	}
	if *evaluation != "" {
		if err := vault.ConfigureEvaluation(ctx, *evaluation, *evalState, *evalReader, *evalSigner); err != nil {
			log.Fatal("initialize isolated benchmark failed")
		}
	}
	if *handbook != "" {
		raw, err := os.ReadFile(*handbook)
		if err != nil {
			log.Fatal("read Phase 1B handbook failed")
		}
		if err := vault.Seed(ctx, data.NewDataset(), raw); err != nil {
			log.Fatalf("seed Phase 1B vault: %v", err)
		}
		log.Print("Phase 1B seed complete")
		return
	}
	accounts, err := data.OpenAccounts(ctx, dsn)
	if err != nil {
		log.Fatal("connect local account database failed")
	}
	defer accounts.Close()
	devices := data.NewDataset().Devices
	if *evaluation == "" {
		if err := accounts.InitializeAccess(ctx, devices); err != nil {
			log.Fatalf("initialize access control: %v", err)
		}
		for _, seed := range []struct{ username, env, role, name string }{
			{"admin", "THESIS_ADMIN_PASSWORD", "operator", "管理员"},
			{"operator", "THESIS_OPERATOR_PASSWORD", "operator", "运维员"},
			{"viewer", "THESIS_VIEWER_PASSWORD", "viewer", "巡检员"},
		} {
			if password := os.Getenv(seed.env); password != "" {
				if err := accounts.CreateInitial(ctx, seed.username, password, seed.role, seed.name); err != nil {
					log.Fatalf("initialize local account %s failed", seed.username)
				}
			}
		}
	}
	runtime, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	var live *data.LiveSampling
	var telemetryCache *data.LiveReadCache
	sessions, err := data.OpenLoginSessions(ctx)
	if err != nil {
		log.Fatal("connect Redis login sessions failed")
	}
	defer sessions.Close()
	var mail *data.AlertEmail
	var mobileSMS *data.MobileSMS
	if *evaluation == "" {
		verificationKey, keyErr := thesis.LoadEmailVerificationKey()
		if keyErr != nil {
			log.Fatal("initialize email verification key failed")
		}
		mail = data.NewAlertEmail(accounts, verificationKey)
		endpoint, smsConfigErr := data.LoadSpugSMSURL()
		codeKey, smsKeyErr := thesis.LoadRegistrationCodeKey()
		if smsConfigErr != nil || smsKeyErr != nil {
			log.Print("Mobile SMS unavailable: check private configuration")
		} else {
			mobileSMS, err = data.NewMobileSMS(accounts, sessions, codeKey, endpoint)
			if err != nil {
				log.Printf("Mobile SMS unavailable: %v", err)
			}
		}
		if cacheKey, keyErr := thesis.LoadTelemetryCacheKey(); keyErr == nil {
			telemetryCache, keyErr = data.NewLiveReadCache(cacheKey)
			if keyErr != nil {
				log.Print("initialize telemetry cache failed")
			}
		} else {
			log.Print("initialize telemetry cache key failed")
		}
		if telemetryCache != nil {
			defer telemetryCache.Close()
		}
		live, err = data.NewLiveSampling(ctx, vault, devices, telemetryCache)
		if err != nil {
			log.Fatal("initialize simulated sampling storage: ", err)
		}
		restore, cancelRestore := context.WithTimeout(ctx, 2*time.Second)
		if err := live.RestoreLatest(restore); err != nil {
			log.Print("restore latest telemetry projection failed")
		}
		cancelRestore()
	}
	gin.SetMode(gin.ReleaseMode)
	engine, err := thesis.NewEngine(accounts, vault, thesis.EngineServices{Sampling: live, Sessions: sessions, Mail: mail, MobileSMS: mobileSMS, TelemetryCache: telemetryCache})
	if err != nil {
		log.Fatalf("initialize replay API: %v", err)
	}
	server := &http.Server{
		Addr: fmt.Sprintf("127.0.0.1:%d", *port), Handler: engine,
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second,
		WriteTimeout: 15 * time.Second, IdleTimeout: time.Minute,
	}
	var workers sync.WaitGroup
	if live != nil {
		workers.Add(2)
		go func() {
			defer workers.Done()
			live.Run(runtime)
		}()
		go func() {
			defer workers.Done()
			mail.Run(runtime, live)
		}()
	}
	shutdownDone := make(chan struct{})
	go func() {
		defer close(shutdownDone)
		<-runtime.Done()
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := server.Shutdown(ctx); err != nil {
			log.Print("could not shut down industrial API: ", err)
		}
	}()
	log.Printf("industrial API listening on http://%s", server.Addr)
	if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
	if runtime.Err() != nil {
		<-shutdownDone
		workers.Wait()
	}
}
