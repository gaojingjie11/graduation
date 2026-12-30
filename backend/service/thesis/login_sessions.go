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
	LoginSessionLimit  = 3
	LoginSessionTTL    = 8 * time.Hour
	AccessTokenTTL     = 30 * time.Minute
	RefreshTokenTTL    = 7 * 24 * time.Hour
	RefreshGraceWindow = 15 * time.Second
)

type RefreshOutcome string

const (
	RefreshRotated RefreshOutcome = "rotated"
	RefreshGrace   RefreshOutcome = "grace"
	RefreshReused  RefreshOutcome = "reused"
	RefreshMissing RefreshOutcome = "missing"
)

// LoginSessions stores active per-device login sessions in Redis with a
// sliding TTL and LRU eviction capped at LoginSessionLimit sessions per user.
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

func userScope(username string, version int64) string {
	return base64.RawURLEncoding.EncodeToString([]byte(username)) + ":" + strconv.FormatInt(version, 10)
}

func legacyLoginKey(username string, version int64) string {
	return "thesis:login:" + userScope(username, version)
}

func sessionIndexKey(username string, version int64) string {
	return "thesis:login:idx:" + userScope(username, version)
}

func sessionHashPrefix(username string, version int64) string {
	return "thesis:login:sess:" + userScope(username, version) + ":"
}

func sessionHashKey(username string, version int64, id string) string {
	return sessionHashPrefix(username, version) + id
}

// Register atomically prunes expired sessions, admits a new session, evicts
// the least-recently-active session(s) above LoginSessionLimit, and sets a
// sliding TTL on both the session hash and index.
var registerDualSession = redis.NewScript(`
	local idx = KEYS[1]
	local sess = KEYS[2]
	local prefix = ARGV[1]
	local sid = ARGV[2]
	local rtHash = ARGV[3]
	local client = ARGV[4]
	local now = tonumber(ARGV[5])
	local limit = tonumber(ARGV[6])
	local ttl = tonumber(ARGV[7])

	local members = redis.call('ZRANGE', idx, 0, -1)
	for _, member in ipairs(members) do
		if member ~= sid and redis.call('EXISTS', prefix .. member) == 0 then
			redis.call('ZREM', idx, member)
		end
	end

	local score = now
	local last = redis.call('ZREVRANGE', idx, 0, 0, 'WITHSCORES')
	if #last == 2 then
		local maxScore = tonumber(last[2])
		if score <= maxScore then
			score = maxScore + 1
		end
	end

	redis.call('HSET', sess,
		'rt_hash', rtHash,
		'prev_rt_hash', '',
		'rotated_at', tostring(now),
		'client', client,
		'created_at', tostring(now),
		'last_seen_at', tostring(now))
	redis.call('EXPIRE', sess, ttl)
	redis.call('ZADD', idx, score, sid)

	local count = redis.call('ZCARD', idx)
	if count > limit then
		local evicted = redis.call('ZRANGE', idx, 0, count - limit - 1)
		for _, oldId in ipairs(evicted) do
			redis.call('ZREM', idx, oldId)
			redis.call('DEL', prefix .. oldId)
		end
	end
	redis.call('EXPIRE', idx, ttl)
	return 1
`)

// Rotate atomically validates the presented refresh token hash, slides the
// session TTL and LRU score, rotates to the next hash, tolerates brief
// multi-tab concurrency within graceMs, and revokes the session on late reuse.
var rotateDualSession = redis.NewScript(`
	local idx = KEYS[1]
	local sess = KEYS[2]
	local sid = ARGV[1]
	local presented = ARGV[2]
	local nextHash = ARGV[3]
	local now = tonumber(ARGV[4])
	local grace = tonumber(ARGV[5])
	local ttl = tonumber(ARGV[6])

	if redis.call('EXISTS', sess) == 0 then
		redis.call('ZREM', idx, sid)
		return 'missing'
	end

	local cur = redis.call('HGET', sess, 'rt_hash') or ''
	local prev = redis.call('HGET', sess, 'prev_rt_hash') or ''
	local rotatedAt = tonumber(redis.call('HGET', sess, 'rotated_at') or '0')

	local score = now
	local last = redis.call('ZREVRANGE', idx, 0, 0, 'WITHSCORES')
	if #last == 2 then
		local maxScore = tonumber(last[2])
		if score <= maxScore then
			score = maxScore + 1
		end
	end

	if cur ~= '' and cur == presented then
		redis.call('HSET', sess,
			'prev_rt_hash', cur,
			'rt_hash', nextHash,
			'rotated_at', tostring(now),
			'last_seen_at', tostring(now))
		redis.call('EXPIRE', sess, ttl)
		redis.call('ZADD', idx, score, sid)
		redis.call('EXPIRE', idx, ttl)
		return 'rotated'
	end

	if prev ~= '' and prev == presented then
		if now - rotatedAt <= grace then
			redis.call('HSET', sess, 'last_seen_at', tostring(now))
			redis.call('EXPIRE', sess, ttl)
			redis.call('ZADD', idx, score, sid)
			redis.call('EXPIRE', idx, ttl)
			return 'grace'
		end
		redis.call('DEL', sess)
		redis.call('ZREM', idx, sid)
		return 'reused'
	end

	-- Session exists for this signed sid, yet presented hash matches neither
	-- current nor previous refresh token: treat as replayed ancestor token.
	redis.call('DEL', sess)
	redis.call('ZREM', idx, sid)
	return 'reused'
`)

var revokeDualSession = redis.NewScript(`
	redis.call('DEL', KEYS[2])
	redis.call('ZREM', KEYS[1], ARGV[1])
	redis.call('LREM', KEYS[3], 0, ARGV[1])
	return 1
`)

// Register admits a session (with optional refresh token hash) and enforces
// the per-account concurrent session limit by evicting the least-recently-active one.
func (s *LoginSessions) Register(ctx context.Context, user string, version int64, id, refreshHash, client string, ttl time.Duration) error {
	if ttl <= 0 {
		ttl = RefreshTokenTTL
	}
	return registerDualSession.Run(ctx, s.client,
		[]string{sessionIndexKey(user, version), sessionHashKey(user, version, id)},
		sessionHashPrefix(user, version), id, refreshHash, client,
		time.Now().UnixMilli(), LoginSessionLimit, int(ttl.Seconds())).Err()
}

// Rotate validates and rotates a refresh token while keeping the session ID
// stable and extending the session's sliding expiration window.
func (s *LoginSessions) Rotate(ctx context.Context, user string, version int64, id, presentedHash, nextHash string, grace, ttl time.Duration) (RefreshOutcome, error) {
	if id == "" || presentedHash == "" || nextHash == "" {
		return RefreshMissing, nil
	}
	if ttl <= 0 {
		ttl = RefreshTokenTTL
	}
	result, err := rotateDualSession.Run(ctx, s.client,
		[]string{sessionIndexKey(user, version), sessionHashKey(user, version, id)},
		id, presentedHash, nextHash, time.Now().UnixMilli(), grace.Milliseconds(), int(ttl.Seconds())).Text()
	if err != nil {
		return RefreshMissing, err
	}
	return RefreshOutcome(result), nil
}

// Active checks whether a valid signed session is still retained in Redis.
// Falls back to the legacy list key so pre-upgrade sessions survive rolling deploys.
func (s *LoginSessions) Active(ctx context.Context, user string, version int64, id string) (bool, error) {
	if id == "" {
		return false, nil
	}
	exists, err := s.client.Exists(ctx, sessionHashKey(user, version, id)).Result()
	if err != nil {
		return false, err
	}
	if exists > 0 {
		return true, nil
	}
	err = s.client.LPos(ctx, legacyLoginKey(user, version), id, redis.LPosArgs{}).Err()
	if err == redis.Nil {
		return false, nil
	}
	return err == nil, err
}

// Revoke removes only the targeted session ID across new and legacy structures.
func (s *LoginSessions) Revoke(ctx context.Context, user string, version int64, id string) error {
	if id == "" {
		return nil
	}
	return revokeDualSession.Run(ctx, s.client,
		[]string{sessionIndexKey(user, version), sessionHashKey(user, version, id), legacyLoginKey(user, version)},
		id).Err()
}
