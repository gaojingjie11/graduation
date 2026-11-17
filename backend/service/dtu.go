package service

import (
	"context"
	"errors"
	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
	"ruitong-new-service/global"
	"ruitong-new-service/model"
	"ruitong-new-service/util"
	"strconv"
)

type dtuService struct {
}

var Dtu dtuService

func (d *dtuService) Get(page *util.Page, interval int, start, end, code string) (any, error) {
	// 从 global.CollMap 中获取指定 interval 和 code 对应的 MongoDB 集合
	v, ok := global.CollMap[interval].Load(code)
	if !ok {
		// 如果 code 不存在，返回错误
		return nil, errors.New("code不存在")
	}
	coll := v.(*mongo.Collection)

	// 构建查询过滤条件
	filter := bson.M{}
	if !(start == "" || end == "") {
		// 如果提供了 start 和 end 时间，添加时间范围过滤
		filter["createTime"] = bson.M{
			"$gte": start, // 大于或等于开始时间
			"$lte": end,   // 小于或等于结束时间
		}
	}

	// 设置查询选项：按 _id 降序排序，并应用分页参数
	opt := page.GetOpts().SetSort(bson.M{"_id": -1})

	// 执行查询，获取符合条件的文档
	cur, err := coll.Find(context.TODO(), filter, opt)
	if err != nil {
		// 如果查询失败，记录错误日志并返回
		global.Log.Error(err.Error())
		return nil, err
	}

	// 解码查询结果到 []model.DeviceData 切片
	var datas []model.DeviceData
	err = cur.All(context.TODO(), &datas)
	if err != nil {
		// 如果解码失败，记录错误日志并返回
		global.Log.Error(err.Error())
		return nil, err
	}

	// 统计符合过滤条件的文档总数
	count, err := coll.CountDocuments(context.TODO(), filter)
	if err != nil {
		// 如果统计失败，记录错误日志并返回
		global.Log.Error(err.Error())
		return nil, err
	}

	// 查询设备信息，从 global.DeviceColl 集合中查找指定 code 的设备
	var device model.Device
	err = global.DeviceColl.FindOne(context.TODO(), bson.M{"code": code}).Decode(&device)
	if err != nil {
		// 如果查找设备失败，记录错误日志并返回
		global.Log.Error(err.Error())
		return nil, err
	}

	// 如果设备有指定的 ShowKeys 且查询结果不为空，过滤数据字段
	if len(device.ShowKeys) != 0 && len(datas) != 0 {
		// 创建 Key 到 Data 索引的映射
		dataIndexMap := make(map[string]int)
		for i, data := range datas[0].Data {
			dataIndexMap[data.Key] = i
		}
		// 根据 ShowKeys 重新构建 Data 字段，仅保留指定的 Key
		var dataNew []model.Data
		for _, key := range device.ShowKeys {
			if idx, ok := dataIndexMap[key]; ok {
				dataNew = append(dataNew, datas[0].Data[idx])
			}
		}
		datas[0].Data = dataNew
	}

	// 返回 JSON 格式的响应，包含查询结果和文档总数
	return gin.H{
		"data":  datas,
		"count": count,
	}, nil
}

func (d *dtuService) BigScreen(interval int, start, end, code string) (any, error) {
	v, ok := global.CollMap[interval].Load(code)
	if !ok {
		return nil, errors.New("code不存在")
	}
	coll := v.(*mongo.Collection)

	filter := bson.M{}
	if !(start == "" || end == "") {
		filter["createTime"] = bson.M{
			"$gte": start,
			"$lte": end,
		}
	}
	opt := options.Find().SetSort(bson.M{"_id": -1})

	cur, err := coll.Find(context.TODO(), filter, opt)
	if err != nil {
		global.Log.Error(err.Error())
		return nil, err
	}

	var datas []model.DeviceData
	err = cur.All(context.TODO(), &datas)
	if err != nil {
		global.Log.Error(err.Error())
		return nil, err
	}

	count, err := coll.CountDocuments(context.TODO(), filter)
	if err != nil {
		global.Log.Error(err.Error())
		return nil, err
	}

	return gin.H{
		"data":  datas,
		"count": count,
	}, nil
}

func (d *dtuService) GetByBslh(interval int) (any, error) {
	cursor, err := global.BslhColl.Find(context.TODO(), bson.M{})
	if err != nil {
		return nil, errors.New("查询焙烧对应炉号失败")
	}
	// 解码查询结果到 []model.Bslh
	var results []model.Bslh
	if err := cursor.All(context.TODO(), &results); err != nil {
		return nil, errors.New("解码焙烧对应炉号结果失败")
	}
	stoveTemps := make([]model.StoveTemperature, 21)
	// 填充数组，Num 使用 ObjectID，Temperature 设置为 -2000
	for i := 0; i < 21; i++ {
		stoveTemps[i] = model.StoveTemperature{
			Num:         i,
			Temperature: -2000,
		}
	}
	for i := 0; i < len(results); i++ {
		v, ok := global.CollMap[0].Load(results[i].BsCode)
		if !ok {
			// 如果 code 不存在，返回错误
			return nil, errors.New("code不存在")
		}
		coll := v.(*mongo.Collection)
		var doc model.DeviceData
		err := coll.FindOne(
			context.TODO(),
			bson.M{},
			options.FindOne().SetSort(bson.M{"createTime": -1}),
		).Decode(&doc)
		if err != nil {
			return nil, errors.New("查找设备" + results[i].BsCode + "失败")
		}
		stoveTemps[results[i].Num].BsCode = results[i].BsCode
		// 从 data 数组中提取“横向均值”
		for _, item := range doc.Data {
			if item.Key == "横向均值" {
				var temp, err = strconv.Atoi(item.Value)
				if err != nil {
					return nil, errors.New("解析横向均值失败")
				}
				stoveTemps[results[i].Num].Temperature = temp
				break
			}
		}
	}
	//0号炉子表示维修
	stoveTemps[0].Temperature = -3000
	return stoveTemps, nil
}
