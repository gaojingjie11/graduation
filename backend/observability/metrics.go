package observability

import (
	"context"
	"sync"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/redis/go-redis/v9"
	"go.mongodb.org/mongo-driver/mongo"
)

const (
	mongoCheckInterval = 15 * time.Second
	mongoCheckTimeout  = 3 * time.Second
	redisCheckInterval = 15 * time.Second
	redisCheckTimeout  = 3 * time.Second
)

var (
	registerOnce     sync.Once
	mongoMonitorOnce sync.Once
	redisMonitorOnce sync.Once

	// MongoDBUp 表示后端能否主动 Ping 通 MongoDB。
	MongoDBUp = prometheus.NewGauge(prometheus.GaugeOpts{
		Namespace: "ruitong",
		Subsystem: "mongodb",
		Name:      "up",
		Help:      "Whether the backend can ping MongoDB (1 = up, 0 = down).",
	})

	// RedisUp 表示后端能否主动 Ping 通 Redis。
	RedisUp = prometheus.NewGauge(prometheus.GaugeOpts{
		Namespace: "ruitong",
		Subsystem: "redis",
		Name:      "up",
		Help:      "Whether the backend can ping Redis (1 = up, 0 = down).",
	})

	// MQTTConnected 表示 Paho MQTT 客户端当前是否连接 Broker。
	MQTTConnected = prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Namespace: "ruitong",
		Subsystem: "mqtt",
		Name:      "connected",
		Help:      "Whether each backend MQTT client is connected (1 = connected, 0 = disconnected).",
	}, []string{"client"})

	MQTTDisconnects = prometheus.NewCounterVec(prometheus.CounterOpts{
		Namespace: "ruitong",
		Subsystem: "mqtt",
		Name:      "disconnects_total",
		Help:      "Total number of MQTT connection losses by client.",
	}, []string{"client"})

	MQTTReconnectAttempts = prometheus.NewCounterVec(prometheus.CounterOpts{
		Namespace: "ruitong",
		Subsystem: "mqtt",
		Name:      "reconnect_attempts_total",
		Help:      "Total number of MQTT automatic reconnect attempts by client.",
	}, []string{"client"})

	MQTTMessagesReceived = prometheus.NewCounter(prometheus.CounterOpts{
		Namespace: "ruitong",
		Subsystem: "mqtt",
		Name:      "messages_received_total",
		Help:      "Total number of MQTT messages received by subscribed handlers.",
	})

	MQTTParseErrors = prometheus.NewCounter(prometheus.CounterOpts{
		Namespace: "ruitong",
		Subsystem: "mqtt",
		Name:      "parse_errors_total",
		Help:      "Total number of MQTT payload parsing or processing failures.",
	})

	MQTTLastMessageTimestamp = prometheus.NewGauge(prometheus.GaugeOpts{
		Namespace: "ruitong",
		Subsystem: "mqtt",
		Name:      "last_message_timestamp_seconds",
		Help:      "Unix timestamp of the most recently received MQTT message.",
	})

	//有labelnames 的地方 可以通过
	//HTTPRequests.WithLabelValues("GET", "/users/:id", "200").Inc()
	//  Prometheus 会记录为：
	//
	//  requests_total{
	//    method="GET",
	//    route="/users/:id",
	//    status="200"
	//  } 1

	// route 使用 Gin 模板路由，而不是真实 URL，避免设备 ID 等形成高基数标签。
	HTTPRequests = prometheus.NewCounterVec(prometheus.CounterOpts{
		Namespace: "ruitong",
		Subsystem: "http",
		Name:      "requests_total",
		Help:      "Total HTTP requests handled by normalized Gin route.",
	}, []string{"method", "route", "status"})

	HTTPRequestDuration = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Namespace: "ruitong",
		Subsystem: "http",
		Name:      "request_duration_seconds",
		Help:      "HTTP request duration by normalized Gin route.",
		Buckets:   prometheus.DefBuckets,
	}, []string{"method", "route"})

	CronLastSuccess = prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Namespace: "ruitong",
		Subsystem: "cron",
		Name:      "last_success_timestamp_seconds",
		Help:      "Unix timestamp of the last cron job run that completed without panic.",
	}, []string{"job"})

	CronFailures = prometheus.NewCounterVec(prometheus.CounterOpts{
		Namespace: "ruitong",
		Subsystem: "cron",
		Name:      "failures_total",
		Help:      "Total number of cron job panics.",
	}, []string{"job"})

	DevicesOnline = prometheus.NewGauge(prometheus.GaugeOpts{
		Namespace: "ruitong",
		Subsystem: "devices",
		Name:      "online",
		Help:      "Number of devices whose latest telemetry is within the configured check interval.",
	})

	DevicesOffline = prometheus.NewGauge(prometheus.GaugeOpts{
		Namespace: "ruitong",
		Subsystem: "devices",
		Name:      "offline",
		Help:      "Number of devices whose latest telemetry exceeds the configured check interval.",
	})
)

// RegisterMetrics 注册业务指标。各 Gauge 从 0 开始，避免服务刚启动时误报正常，
// 也保证依赖尚未完成第一次检查时指标已经出现在 /metrics 中。
func RegisterMetrics() {
	registerOnce.Do(func() {
		prometheus.MustRegister(
			MongoDBUp,
			RedisUp,
			MQTTConnected,
			MQTTDisconnects,
			MQTTReconnectAttempts,
			MQTTMessagesReceived,
			MQTTParseErrors,
			MQTTLastMessageTimestamp,
			HTTPRequests,
			HTTPRequestDuration,
			CronLastSuccess,
			CronFailures,
			DevicesOnline,
			DevicesOffline,
		)

		MongoDBUp.Set(0)
		RedisUp.Set(0)
		MQTTConnected.WithLabelValues("main").Set(0)
		MQTTConnected.WithLabelValues("bridge").Set(0)
		MQTTLastMessageTimestamp.Set(0)
		DevicesOnline.Set(0)
		DevicesOffline.Set(0)
	})
}

func ObserveMQTTMessage() {
	MQTTMessagesReceived.Inc()
	MQTTLastMessageTimestamp.SetToCurrentTime()
}

func ObserveMQTTParseError() {
	MQTTParseErrors.Inc()
}

func ObserveDeviceStatus(online, offline int) {
	DevicesOnline.Set(float64(online))
	DevicesOffline.Set(float64(offline))
}

// StartMongoDBMonitor 每 15 秒主动检测一次 MongoDB，而不是只反映进程是否存活。
func StartMongoDBMonitor(client *mongo.Client) {
	mongoMonitorOnce.Do(func() {
		checkMongoDB(client)
		go func() {
			ticker := time.NewTicker(mongoCheckInterval)
			defer ticker.Stop()
			for range ticker.C {
				checkMongoDB(client)
			}
		}()
	})
}

func checkMongoDB(client *mongo.Client) {
	if client == nil {
		MongoDBUp.Set(0)
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), mongoCheckTimeout)
	defer cancel()
	if err := client.Ping(ctx, nil); err != nil {
		MongoDBUp.Set(0)
		return
	}
	MongoDBUp.Set(1)
}

// StartRedisMonitor 每 15 秒主动检测一次 Redis。
func StartRedisMonitor(client *redis.Client) {
	redisMonitorOnce.Do(func() {
		checkRedis(client)
		go func() {
			ticker := time.NewTicker(redisCheckInterval)
			defer ticker.Stop()
			for range ticker.C {
				checkRedis(client)
			}
		}()
	})
}

func checkRedis(client *redis.Client) {
	if client == nil {
		RedisUp.Set(0)
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), redisCheckTimeout)
	defer cancel()
	if err := client.Ping(ctx).Err(); err != nil {
		RedisUp.Set(0)
		return
	}
	RedisUp.Set(1)
}
