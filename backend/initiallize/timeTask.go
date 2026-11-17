package initiallize

import (
	"fmt"
	"github.com/robfig/cron"
	"github.com/spf13/viper"
	"go.uber.org/zap"
	"log"
	"ruitong-new-service/global"
	"ruitong-new-service/observability"
	"ruitong-new-service/service"
	"runtime"
)

func TimeTaskInit() {
	start := viper.GetString("start")
	if start != "on" && runtime.GOOS != "linux" {
		return
	}
	c := cron.New()

	// 添加一个 cron job，使用 cron 表达式
	//c.AddFunc("0 * * * * *", OneMin)
	//每15分钟
	err := c.AddFunc("0 */15 * * * *", func() { runObservedCron("fifteen_min", FifteenMin) })
	if err != nil {
		log.Fatal(err)
	}

	//每5分钟
	err = c.AddFunc("0 */5 * * * *", func() { runObservedCron("five_min", FiveMin) })
	if err != nil {
		log.Fatal(err)
	}

	//每60分钟
	err = c.AddFunc("0 0 * * * *", func() { runObservedCron("one_hour", OneHour) })
	if err != nil {
		log.Fatal(err)
	}

	//每天
	err = c.AddFunc("0 3 0 * * *", func() { runObservedCron("one_day", OneDay) })
	if err != nil {
		log.Fatal(err)
	}

	// 启动 cron scheduler
	c.Start()
	global.LogInfo.Info("cron start")

	// 阻塞主 goroutine，让程序持续运行
	select {}
}

func runObservedCron(name string, job func()) {
	defer func() {
		if recovered := recover(); recovered != nil {
			observability.CronFailures.WithLabelValues(name).Inc()
			global.Log.Error("cron job panicked",
				zap.String("component", "cron"),
				zap.String("job", name),
				zap.String("panic", fmt.Sprint(recovered)),
			)
		}
	}()
	job()
	observability.CronLastSuccess.WithLabelValues(name).SetToCurrentTime()
}

func FiveMin() {
	service.LatestData.CheckStatus()
}

func FifteenMin() {
	service.TimeTask.FifMin()
	//service.TimeTask.FifMinCulCount()
}

func OneHour() {
	service.TimeTask.Hour()
	service.TimeTask.HourAvg()

}
func OneDay() {
	service.TimeTask.Day()
}
