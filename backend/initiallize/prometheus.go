package initiallize

import (
	"errors"
	"log"
	"net/http"
	"time"

	"github.com/prometheus/client_golang/prometheus/promhttp"

	"ruitong-new-service/observability"
)

func InitPrometheus() {
	observability.RegisterMetrics()

	go func() {
		//这里的 mux 是一个路由分发器
		mux := http.NewServeMux()
		mux.Handle("/metrics", promhttp.Handler())
		server := &http.Server{
			Addr:              ":8070",
			Handler:           mux,
			ReadHeaderTimeout: 5 * time.Second,
		}
		if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Printf("prometheus metrics server stopped: %v", err)
		}
	}()
}
