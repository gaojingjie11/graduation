package controller

import (
	"github.com/gin-gonic/gin"
	"net/http"
	"ruitong-new-service/model"
	"ruitong-new-service/service"
	"ruitong-new-service/util"
)

type bslhController struct {
}

var Bslh bslhController

func (b *bslhController) Add(c *gin.Context) {
	var bslh []model.Bslh
	if err := c.ShouldBindJSON(&bslh); err != nil {
		c.JSON(http.StatusOK, util.ErrorMess("参数错误", err.Error()))
		return
	}

	err := service.BslhSvc.Add(bslh)
	if err != nil {
		c.JSON(http.StatusOK, util.ErrorMess("添加焙烧对应炉号失败", err.Error()))
		return
	}

	c.JSON(http.StatusOK, util.SuccessMess("添加焙烧对应炉号成功", nil))
}

func (b *bslhController) GetAll(c *gin.Context) {
	data, err := service.BslhSvc.GetAll()
	if err != nil {
		c.JSON(http.StatusOK, util.ErrorMess("查询失败", err))
	}
	c.JSON(http.StatusOK, util.SuccessMess("获取数据成功", data))

}
