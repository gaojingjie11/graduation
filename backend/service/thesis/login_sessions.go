package thesis

import (
	"context"
	"encoding/base64"
	"os"
	"strconv"
	"time"

	"github.com/redis/go-redis/v9"
)

const (
	LoginSessionLimit = 3
	LoginSessionTTL   = 8 * time.Hour
)

// LoginSessions registers session IDs. The signed JWT stays with the client.
type LoginSessions struct {
	client *redis.Client
}

// OpenLoginSessions is configured for the project's dedicated local Redis by default.
func OpenLoginSessions(ctx context.Context) (*LoginSessions, error) {
	addr := os.Getenv("THESIS_REDIS_ADDR")
	if addr == "" {
		addr = "127.0.0.1:6382"
	}
	store := &LoginSessions{client: redis.NewClient(&redis.Options{
		Addr: addr, Password: os.Getenv("THESIS_REDIS_PASSWORD"),
		DialTimeout: time.Second, ReadTimeout: 2 * time.Second, WriteTimeout: 2 * time.Second,
		MaxRetries: 2, ConnMaxIdleTime: 5 * time.Minute,
	})}
	if err := store.client.Ping(ctx).Err(); err != nil {
		_ = store.Close()
		return nil, err
	}
	return store, nil
}

func (s *LoginSessions) Close() error { return s.client.Close() }

func loginSessionKey(username string, version int64) string {
	return "thesis:login:" + base64.RawURLEncoding.EncodeToString([]byte(username)) + ":" + strconv.FormatInt(version, 10)
}

var registerLoginSession = redis.NewScript(`
	redis.call('LREM', KEYS[1], 0, ARGV[1])
	redis.call('RPUSH', KEYS[1], ARGV[1])
	redis.call('LTRIM', KEYS[1], -tonumber(ARGV[2]), -1)
	redis.call('EXPIRE', KEYS[1], ARGV[3])
	return 1
`)

// Register atomically admits a new session and evicts the oldest session above the limit.
func (s *LoginSessions) Register(ctx context.Context, user string, version int64, id string) error {
	return registerLoginSession.Run(ctx, s.client, []string{loginSessionKey(user, version)},
		id, LoginSessionLimit, int(LoginSessionTTL.Seconds())).Err()
}

// Active checks whether a valid signed session has been retained.
func (s *LoginSessions) Active(ctx context.Context, user string, version int64, id string) (bool, error) {
	if id == "" {
		return false, nil
	}
	err := s.client.LPos(ctx, loginSessionKey(user, version), id, redis.LPosArgs{}).Err()
	if err == redis.Nil {
		return false, nil
	}
	return err == nil, err
}

// Revoke removes only the session making the logout request.
func (s *LoginSessions) Revoke(ctx context.Context, user string, version int64, id string) error {
	return s.client.LRem(ctx, loginSessionKey(user, version), 0, id).Err()
}
