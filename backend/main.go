package main

import (
	"context"
	"errors"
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
	cfg := viper.New()
	cfg.SetConfigFile("config/accounts.local.yaml")
	if err := cfg.ReadInConfig(); err != nil {
		log.Fatalf("read local account database configuration: %v", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	dsn := cfg.GetString("postgres.dsn")
	if override := os.Getenv("THESIS_PG_DSN"); override != "" {
		dsn = override
	}
	accounts, err := data.OpenAccounts(ctx, dsn)
	if err != nil {
		log.Fatal("connect local account database failed")
	}
	defer accounts.Close()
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
	gin.SetMode(gin.ReleaseMode)
	engine, err := thesis.NewEngine(accounts)
	if err != nil {
		log.Fatalf("initialize replay API: %v", err)
	}
	server := &http.Server{
		Addr: "127.0.0.1:8092", Handler: engine,
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second,
		WriteTimeout: 15 * time.Second, IdleTimeout: time.Minute,
	}
	log.Printf("industrial replay API listening on http://%s", server.Addr)
	if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}
