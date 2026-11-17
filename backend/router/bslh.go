package router

import (
	"github.com/gin-gonic/gin"
	"ruitong-new-service/controller"
)

// 焙烧炉号对应表
func Bslh(engine *gin.Engine) {
	user := engine.Group("bslh")
	{
		user.POST("/add", controller.Bslh.Add)
		user.GET("/getAll", controller.Bslh.GetAll)
	}
}
