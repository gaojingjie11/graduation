package middleware

import (
	"strconv"
	"time"

	"github.com/gin-gonic/gin"

	"ruitong-new-service/observability"
)

// Prometheus 只使用 Gin 注册后的固定路由作为 label，避免设备 ID、项目 ID
// 等真实 URL 参数进入指标并造成高基数。
func Prometheus() gin.HandlerFunc {
	return func(c *gin.Context) {
		startedAt := time.Now()
		//等到后面的中间件都执行完毕之后 再执行后续的 因为后面的handler还没执行 不能代表最终响应
		c.Next()

		//c.FullPath得到的是 路由模板 不是含有:id 这种可能出现很多的路径
		route := c.FullPath()
		if route == "" {
			route = "unknown"
		}
		method := c.Request.Method
		observability.HTTPRequests.WithLabelValues(method, route, strconv.Itoa(c.Writer.Status())).Inc()
		observability.HTTPRequestDuration.WithLabelValues(method, route).Observe(time.Since(startedAt).Seconds())
	}
}
