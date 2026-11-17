package controller

import (
	"net/http"
	"ruitong-new-service/model"
	"ruitong-new-service/service"
	"ruitong-new-service/util"

	"github.com/gin-gonic/gin"
)

type visualizationController struct{}

var Visualization visualizationController

func (*visualizationController) PlatformTree(c *gin.Context) {
	data, err := service.Visualization.PlatformTree()
	if err != nil {
		c.JSON(http.StatusOK, util.ErrorMess("获取可视化目录失败", err.Error()))
		return
	}
	c.JSON(http.StatusOK, util.SuccessMess("获取可视化目录成功", data))
}

func (*visualizationController) PlatformAll(c *gin.Context) {
	platforms, modules, err := service.Visualization.PlatformAll()
	if err != nil {
		c.JSON(http.StatusOK, util.ErrorMess("获取可视化平台失败", err.Error()))
		return
	}
	c.JSON(http.StatusOK, util.SuccessMess("获取可视化平台成功", gin.H{"platforms": platforms, "modules": modules}))
}

func (*visualizationController) AddPlatform(c *gin.Context) {
	var platform model.VisualizationPlatform
	if err := c.ShouldBindJSON(&platform); err != nil {
		c.JSON(http.StatusOK, util.ErrorMess("参数错误", err.Error()))
		return
	}
	if err := service.Visualization.AddPlatform(&platform); err != nil {
		c.JSON(http.StatusOK, util.ErrorMess("添加可视化平台失败", err.Error()))
		return
	}
	c.JSON(http.StatusOK, util.SuccessMess("添加可视化平台成功", platform))
}

func (*visualizationController) UpdatePlatform(c *gin.Context) {
	var platform model.VisualizationPlatform
	if err := c.ShouldBindJSON(&platform); err != nil {
		c.JSON(http.StatusOK, util.ErrorMess("参数错误", err.Error()))
		return
	}
	if err := service.Visualization.UpdatePlatform(&platform); err != nil {
		c.JSON(http.StatusOK, util.ErrorMess("更新可视化平台失败", err.Error()))
		return
	}
	c.JSON(http.StatusOK, util.SuccessMess("更新可视化平台成功", platform))
}

func (*visualizationController) DisablePlatform(c *gin.Context) {
	var body struct {
		ID      string `json:"id"`
		Enabled *bool  `json:"enabled"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusOK, util.ErrorMess("参数错误", err.Error()))
		return
	}
	enabled := false
	if body.Enabled != nil {
		enabled = *body.Enabled
	}
	if err := service.Visualization.DisablePlatform(body.ID, enabled); err != nil {
		c.JSON(http.StatusOK, util.ErrorMess("更新可视化平台状态失败", err.Error()))
		return
	}
	c.JSON(http.StatusOK, util.SuccessMess("更新可视化平台状态成功", nil))
}

func (*visualizationController) DeletePlatform(c *gin.Context) {
	var body struct {
		ID string `json:"id"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusOK, util.ErrorMess("参数错误", err.Error()))
		return
	}
	if err := service.Visualization.DeletePlatform(body.ID); err != nil {
		c.JSON(http.StatusOK, util.ErrorMess("删除可视化平台失败", err.Error()))
		return
	}
	c.JSON(http.StatusOK, util.SuccessMess("删除可视化平台成功", nil))
}

func (*visualizationController) AddModule(c *gin.Context) {
	var module model.VisualizationModule
	if err := c.ShouldBindJSON(&module); err != nil {
		c.JSON(http.StatusOK, util.ErrorMess("参数错误", err.Error()))
		return
	}
	if err := service.Visualization.AddModule(&module); err != nil {
		c.JSON(http.StatusOK, util.ErrorMess("添加可视化模块失败", err.Error()))
		return
	}
	c.JSON(http.StatusOK, util.SuccessMess("添加可视化模块成功", module))
}

func (*visualizationController) UpdateModule(c *gin.Context) {
	var module model.VisualizationModule
	if err := c.ShouldBindJSON(&module); err != nil {
		c.JSON(http.StatusOK, util.ErrorMess("参数错误", err.Error()))
		return
	}
	if err := service.Visualization.UpdateModule(&module); err != nil {
		c.JSON(http.StatusOK, util.ErrorMess("更新可视化模块失败", err.Error()))
		return
	}
	c.JSON(http.StatusOK, util.SuccessMess("更新可视化模块成功", module))
}

func (*visualizationController) DisableModule(c *gin.Context) {
	var body struct {
		ID      string `json:"id"`
		Enabled *bool  `json:"enabled"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusOK, util.ErrorMess("参数错误", err.Error()))
		return
	}
	enabled := false
	if body.Enabled != nil {
		enabled = *body.Enabled
	}
	if err := service.Visualization.DisableModule(body.ID, enabled); err != nil {
		c.JSON(http.StatusOK, util.ErrorMess("更新可视化模块状态失败", err.Error()))
		return
	}
	c.JSON(http.StatusOK, util.SuccessMess("更新可视化模块状态成功", nil))
}

func (*visualizationController) DeleteModule(c *gin.Context) {
	var body struct {
		ID string `json:"id"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusOK, util.ErrorMess("参数错误", err.Error()))
		return
	}
	if err := service.Visualization.DeleteModule(body.ID); err != nil {
		c.JSON(http.StatusOK, util.ErrorMess("删除可视化页面失败", err.Error()))
		return
	}
	c.JSON(http.StatusOK, util.SuccessMess("删除可视化页面成功", nil))
}
