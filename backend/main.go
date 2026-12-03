package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/spf13/viper"
	data "ruitong-new-service/service/thesis"

	"ruitong-new-service/router/thesis"
)

func main() {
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
	cfg := viper.New()
	cfg.SetConfigFile("config/accounts.local.yaml")
	if err := cfg.ReadInConfig(); err != nil {
		log.Fatalf("read local account database configuration: %v", err)
	}
	dsn := cfg.GetString("postgres.dsn")
	if override := os.Getenv("THESIS_PG_DSN"); override != "" {
		dsn = override
	}
	accounts, err := data.OpenAccounts(ctx, dsn)
	if err != nil {
		log.Fatal("connect local account database failed")
	}
	defer accounts.Close()
	if *evaluation == "" {
		if err := accounts.InitializeAccess(ctx, data.NewDataset().Devices); err != nil {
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
	gin.SetMode(gin.ReleaseMode)
	engine, err := thesis.NewEngine(accounts, vault)
	if err != nil {
		log.Fatalf("initialize replay API: %v", err)
	}
	server := &http.Server{
		Addr: fmt.Sprintf("127.0.0.1:%d", *port), Handler: engine,
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second,
		WriteTimeout: 15 * time.Second, IdleTimeout: time.Minute,
	}
	log.Printf("industrial replay API listening on http://%s", server.Addr)
	if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}
