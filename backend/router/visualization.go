package router

import (
	"github.com/gin-gonic/gin"
	"ruitong-new-service/controller"
)

func Visualization(engine *gin.Engine) {
	visualization := engine.Group("/visualization")
	{
		visualization.GET("/platform/tree", controller.Visualization.PlatformTree)
		visualization.GET("/platform/all", controller.Visualization.PlatformAll)
		visualization.POST("/platform/add", controller.Visualization.AddPlatform)
		visualization.POST("/platform/update", controller.Visualization.UpdatePlatform)
		visualization.POST("/platform/disable", controller.Visualization.DisablePlatform)
		visualization.DELETE("/platform/delete", controller.Visualization.DeletePlatform)
		visualization.POST("/module/add", controller.Visualization.AddModule)
		visualization.POST("/module/update", controller.Visualization.UpdateModule)
		visualization.POST("/module/disable", controller.Visualization.DisableModule)
		visualization.DELETE("/module/delete", controller.Visualization.DeleteModule)
	}
}
