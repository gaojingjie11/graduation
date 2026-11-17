package initiallize

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"runtime"
	"time"

	"ruitong-new-service/global"
	"ruitong-new-service/model"

	"go.uber.org/zap"
	"go.uber.org/zap/zapcore"
)

const mongoLogWriteTimeout = 3 * time.Second

// mongoWriter 实现 zapcore.WriteSyncer 所需的 Write 方法，使现有日志仍然
type mongoWriter struct{}

var mongodb mongoWriter

func ZapInit() {
	encoderConfig := zap.NewProductionEncoderConfig()
	encoderConfig.EncodeTime = zapcore.ISO8601TimeEncoder
	encoderConfig.EncodeLevel = zapcore.LowercaseLevelEncoder

	stdoutWriter := zapcore.Lock(os.Stdout)
	stdoutCore := zapcore.NewCore(
		//编码成 json的配置
		zapcore.NewJSONEncoder(encoderConfig),
		stdoutWriter,
		zap.NewAtomicLevelAt(zap.InfoLevel),
	)

	// LogInfo 只写 stdout，适合连接成功、定时任务启动等普通运行日志。
	global.LogInfo = zap.New(stdoutCore, zap.AddCaller())

	if runtime.GOOS == "linux" {
		// 保留原有 Linux 环境写 MongoDB 的行为，但通过 NewTee 同时写 stdout。
		// NewTee 中某个输出失败不会撤销另一个已经完成的输出，因此 MongoDB
		// 不可用时，stdout 中仍然保留可供 Alloy 收集的故障证据。
		mongoCore := zapcore.NewCore(
			zapcore.NewJSONEncoder(encoderConfig),
			zapcore.AddSync(&mongodb),
			zap.NewAtomicLevelAt(zap.InfoLevel),
		)
		global.Log = zap.New(zapcore.NewTee(stdoutCore, mongoCore), zap.AddCaller())
	} else {
		// 本地开发环境通常没有生产 MongoDB 日志集合，只写 stdout 即可。
		global.Log = zap.New(stdoutCore, zap.AddCaller())
	}
}

func (mw *mongoWriter) Write(p []byte) (n int, err error) {
	var entry struct {
		Level  string `json:"level"`
		Caller string `json:"caller"`
		Msg    string `json:"msg"`
	}
	if err = json.Unmarshal(p, &entry); err != nil {
		return 0, err
	}
	if entry.Level == "" || entry.Caller == "" || entry.Msg == "" {
		return 0, errors.New("zap log is missing level, caller, or msg")
	}
	if global.LogColl == nil {
		return 0, errors.New("MongoDB log collection is not initialized")
	}

	log := model.Log{
		Level:  entry.Level,
		Time:   time.Now().Format("2006-01-02 15:04:05"),
		Caller: entry.Caller,
		Msg:    entry.Msg,
	}
	ctx, cancel := context.WithTimeout(context.Background(), mongoLogWriteTimeout)
	defer cancel()

	_, err = global.LogColl.InsertOne(ctx, log)
	if err != nil {
		return 0, err
	}

	return len(p), nil
}
