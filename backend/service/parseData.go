package service

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/redis/go-redis/v9"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
	"reflect"
	"ruitong-new-service/global"
	"ruitong-new-service/model"
	"ruitong-new-service/observability"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"
)

type parseData struct {
}

var ParseData parseData

type jsonType struct {
	DeviceCode string         `json:"did"`
	Data       map[string]any `json:"data"`
}

func (p *parseData) Json(s string) {
	defer func() {
		if err := recover(); err != nil {
			observability.ObserveMQTTParseError()
			global.Log.Error(err.(error).Error() + "dtu解析错误 原始数据:" + s)
		}
	}()

	var jsonData jsonType
	if err := json.Unmarshal([]byte(s), &jsonData); err != nil {
		observability.ObserveMQTTParseError()
		global.Log.Error(err.Error())
		return
	}

	// 生成data
	var datas []model.Data
	for k, v := range jsonData.Data {
		var value string
		switch reflect.TypeOf(v).Kind() {
		case reflect.Float64:
			value = strconv.FormatFloat(v.(float64), 'g', -1, 64)
		case reflect.String:
			value = v.(string)
		default:
			global.Log.Error("mqtt数据类型未知")
		}
		datas = append(datas, model.Data{
			Key:   k,
			Value: value,
		})
	}
	var device model.Device
	err := global.DeviceColl.FindOne(context.TODO(), bson.M{"code": jsonData.DeviceCode}).Decode(&device)
	if err != nil {
		global.Log.Error(err.Error())
	}
	if device.Sort == nil || len(device.Sort) == 0 {
		sort.Slice(datas, func(i, j int) bool {
			return datas[i].Key < datas[j].Key
		})
	} else {
		var datasNow []model.Data
		for _, key := range device.Sort {
			for i, data := range datas {
				if data.Key == key {
					datasNow = append(datasNow, data)
					datas = append(datas[:i], datas[i+1:]...)
					break
				}
			}
		}
		sort.Slice(datas, func(i, j int) bool {
			return datas[i].Key < datas[j].Key
		})
		datasNow = append(datasNow, datas...)
		datas = datasNow
	}

	now := time.Now()
	deviceData := model.DeviceData{
		Code:       jsonData.DeviceCode,
		Data:       datas,
		CreateTime: now.Format("2006-01-02 15:04") + ":00",
	}
	if runtime.GOOS != "linux" {
		bytes, err := json.Marshal(deviceData)
		if err != nil {
			global.Log.Error(err.Error())
		}
		global.LogInfo.Info(string(bytes))
	}

	filledData, err := p.insertDtuData(&deviceData)
	if err != nil {
		global.Log.Error(err.Error())
	}
	deviceData.Data = filledData
	//插入的函数应该是调用函数，把code和data和缺失字段都传入这个函数，这个函数去查询一下最全数据库然后查询出来空字符串的值，然后把deviceData里的value填充一下
	err = LatestData.UpdateData(deviceData.Code, deviceData.Data)
	if err != nil {
		global.Log.Error(err.Error())
	}

	p.updateDeviceSort(&deviceData, device.Sort)
}

func (p *parseData) Cems(s string, code string) {
	defer func() {
		if err := recover(); err != nil {
			observability.ObserveMQTTParseError()
			global.Log.Error(err.(error).Error() + "cems解析错误 原始数据:" + s)
		}
	}()

	if s[0:2] != "##" {
		return
	}

	now := time.Now()
	var signal string
	var datas []model.Data

	parts := strings.Split(s, "&&")
	// 获取signal
	kvList := strings.Split(parts[0], ";")
	for _, kv := range kvList {
		kv := strings.Split(kv, "=")
		key := kv[0]
		if key == "CN" {
			signal = kv[1]
			break
		}
	}
	// 循环数据kv
	units := strings.Split(parts[1], ";")
	for _, unit := range units {
		kvList = strings.Split(unit, ",")
		for _, kv := range kvList {
			kv := strings.Split(kv, "=")
			if kv[0] == "DataTime" {
				if signal == "2061" || signal == "2031" {
					_, err := global.Redis.Get(context.TODO(), "repeatJudge:"+code+":"+signal+":"+kv[1]).Result()
					if errors.Is(err, redis.Nil) {
						if signal == "2061" {
							_, err = global.Redis.Set(context.TODO(), "repeatJudge:"+code+":"+signal+":"+kv[1], 0, 3*time.Hour).Result()
						} else {
							_, err = global.Redis.Set(context.TODO(), "repeatJudge:"+code+":"+signal+":"+kv[1], 0, 3*24*time.Hour).Result()
						}
						if err != nil {
							global.Log.Error(err.Error())
							return
						}
					} else if err != nil {
						global.Log.Error(err.Error())
						return
					} else {
						return
					}
				}
				continue
			}
			if strings.Contains(kv[0], "Flag") {
				continue
			}
			datas = append(datas, model.Data{
				Key:   kv[0],
				Value: kv[1],
			})
		}
	}

	var device model.Device
	err := global.DeviceColl.FindOne(context.TODO(), bson.M{"code": code}).Decode(&device)
	if err != nil {
		global.Log.Error(err.Error())
	}
	// 对datas排序
	if device.Sort == nil || len(device.Sort) == 0 {
		sort.Slice(datas, func(i, j int) bool {
			return datas[i].Key < datas[j].Key
		})
	} else {
		var datasNow []model.Data
		for _, key := range device.Sort {
			for i, data := range datas {
				if data.Key == key {
					datasNow = append(datasNow, data)
					datas = append(datas[:i], datas[i+1:]...)
					break
				}
			}
		}
		sort.Slice(datas, func(i, j int) bool {
			return datas[i].Key < datas[j].Key
		})
		datasNow = append(datasNow, datas...)
		datas = datasNow
	}

	// 从redis读取协议解析
	for i, data := range datas {
		value, err := global.Redis.Get(context.TODO(), global.CemsKeyPrefix+data.Key).Result()
		if err != nil {
			global.Log.Error(err.Error() + "key:" + data.Key)
			continue
		}
		datas[i].Key = value
	}

	// 组装数据
	deviceData := &model.DeviceData{
		Code:       code,
		Data:       datas,
		CreateTime: now.Format("2006-01-02 15:04") + ":00",
	}

	// 插入数据库
	filledData, err := p.insertCemsData(deviceData, signal)
	if err != nil {
		global.Log.Error(err.Error())
	}
	deviceData.Data = filledData

	// 更新最新数据
	if signal == "2011" {
		if err := LatestData.UpdateData(deviceData.Code, deviceData.Data); err != nil {
			global.Log.Error(err.Error())
		}
	}
	if signal == "2051" {
		p.updateDeviceSort(deviceData, device.Sort)
	}
}

func (p *parseData) insertDtuData(deviceData *model.DeviceData) ([]model.Data, error) {
	ctx := context.Background()

	// 保留原始上报数据，避免补值后再拿去更新 fullData
	rawData := make([]model.Data, len(deviceData.Data))
	copy(rawData, deviceData.Data)

	filter := bson.M{"code": deviceData.Code}

	var fullData model.FullData
	err := global.FullDataColl.FindOne(ctx, filter).Decode(&fullData)
	if err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			fullDoc := model.FullData{
				Code:       deviceData.Code,
				Data:       rawData,
				Signal:     "",
				CreateTime: deviceData.CreateTime,
			}
			_, err = global.FullDataColl.InsertOne(ctx, fullDoc)
			if err != nil {
				global.Log.Error(err.Error())
				return nil, err
			}
		} else {
			global.Log.Error(err.Error())
			return nil, err
		}
	} else {
		// 用 fullData 补当前 data
		filledData := FillData(rawData, fullData.Data)
		deviceData.Data = filledData

		// 用当前原始非空值更新 fullData
		fullMap := dataSliceToMap(fullData.Data)
		for _, d := range rawData {
			if d.Value != "" {
				fullMap[d.Key] = d.Value
			}
		}
		newFullData := mapToData(fullMap)

		_, err = global.FullDataColl.UpdateOne(
			ctx,
			filter,
			bson.M{
				"$set": bson.M{
					"data": newFullData,
				},
			},
		)
		if err != nil {
			global.Log.Error(err.Error())
			return nil, err
		}
	}

	coll, ok := global.CollMap[0].Load(deviceData.Code)
	if !ok {
		err = errors.New(deviceData.Code + "数据库不存在")
		global.Log.Error(err.Error())
		return nil, err
	}

	_, err = coll.(*mongo.Collection).InsertOne(ctx, deviceData)
	if err != nil {
		global.Log.Error(err.Error())
		return nil, err
	}

	return deviceData.Data, nil
}
func (p *parseData) insertCemsData(deviceData *model.DeviceData, signal string) ([]model.Data, error) {
	ctx := context.TODO()

	var coll *mongo.Collection
	switch signal {
	case "2011":
		coll = global.CemsRealtimeColl
	case "2051":
		coll = global.CemsMinuteColl
	case "2061":
		coll = global.CemsHourColl
	case "2031":
		coll = global.CemsDayColl
	default:
		err := errors.New("cems 未知时间粒度表示:" + signal)
		global.Log.Error(err.Error())
		return nil, err
	}

	// 保留原始上报数据，避免补值后再拿去更新 fullData
	rawData := make([]model.Data, len(deviceData.Data))
	copy(rawData, deviceData.Data)

	filter := bson.M{
		"code":   deviceData.Code,
		"signal": signal,
	}

	var fullData model.FullData
	err := global.FullDataColl.FindOne(ctx, filter).Decode(&fullData)
	if err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			fullDoc := model.FullData{
				Code:       deviceData.Code,
				Data:       rawData,
				Signal:     signal,
				CreateTime: deviceData.CreateTime,
			}
			_, err = global.FullDataColl.InsertOne(ctx, fullDoc)
			if err != nil {
				global.Log.Error(err.Error())
				return nil, err
			}
			deviceData.Data = rawData
		} else {
			global.Log.Error(err.Error())
			return nil, err
		}
	} else {
		// 用 fullData 补当前 data
		filledData := FillData(rawData, fullData.Data)
		deviceData.Data = filledData

		// 用当前原始非空值更新 fullData
		fullMap := dataSliceToMap(fullData.Data)
		for _, d := range rawData {
			if d.Value != "" {
				fullMap[d.Key] = d.Value
			}
		}
		newFullData := mapToData(fullMap)

		_, err = global.FullDataColl.UpdateOne(
			ctx,
			filter,
			bson.M{
				"$set": bson.M{
					"data": newFullData,
				},
			},
		)
		if err != nil {
			global.Log.Error(err.Error())
			return nil, err
		}
	}

	_, err = coll.InsertOne(ctx, deviceData)
	if err != nil {
		global.Log.Error(err.Error())
		return nil, err
	}

	// 更新大屏 redis
	if signal == "2061" {
		p.insertRedis(deviceData.Code, coll)
	}

	return deviceData.Data, nil
}

func (p *parseData) insertRedis(code string, coll *mongo.Collection) {
	//存入大屏redis

	key := "Screen:" + code
	cur, err := coll.Find(context.TODO(), bson.M{"code": code}, options.Find().SetSort(bson.M{"createTime": -1}).SetLimit(24))
	if err != nil {
		global.Log.Error(err.Error())
		return
	}
	var deviceDatas []model.DeviceData
	err = cur.All(context.TODO(), &deviceDatas)
	if err != nil {
		global.Log.Error(err.Error())
		return
	}
	marshal, err := json.Marshal(deviceDatas)
	if err != nil {
		global.Log.Error(err.Error())
		return
	}
	err = global.Redis.Set(context.TODO(), key, marshal, 0).Err()
	if err != nil {
		global.Log.Error(err.Error())
		return
	}
	return
}

func (p *parseData) updateDeviceSort(deviceData *model.DeviceData, sort []string) {
	// 从 deviceData.Data 提取出当前 key 集合
	var sortString []string
	for _, data := range deviceData.Data {
		sortString = append(sortString, data.Key)
	}
	update := bson.M{}
	// 如果 sort 不为空，也就是上次有sort就比较集合是否一致
	if len(sort) > 0 {
		if sameKeys(sort, sortString) {
			// 键集合相同，不更新
			return
		}
	}
	//不相同就要全部更新
	update["showKeys"] = sortString
	update["sort"] = sortString
	_, err := global.DeviceColl.UpdateOne(
		context.TODO(),
		bson.M{"code": deviceData.Code},
		bson.M{"$set": update},
	)
	if err != nil {
		global.Log.Error(err.Error())
	}
}

// sameKeys 判断两个字符串切片的集合是否相同（不关心顺序）
func sameKeys(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}

	set := make(map[string]struct{}, len(a))
	for _, v := range a {
		set[v] = struct{}{}
	}

	for _, v := range b {
		if _, ok := set[v]; !ok {
			return false
		}
	}

	return true
}
func FillData(datas []model.Data, fullDatas []model.Data) []model.Data {
	filledDatas := make([]model.Data, len(datas))
	copy(filledDatas, datas)

	fullMap := make(map[string]string, len(fullDatas))
	for _, d := range fullDatas {
		fullMap[d.Key] = d.Value
	}

	for i := range filledDatas {
		if filledDatas[i].Value == "" {
			if v, ok := fullMap[filledDatas[i].Key]; ok && v != "" {
				filledDatas[i].Value = v
			}
		}
	}

	return filledDatas
}
func dataSliceToMap(datas []model.Data) map[string]string {
	m := make(map[string]string, len(datas))
	for _, d := range datas {
		m[d.Key] = d.Value
	}
	return m
}

func mapToData(m map[string]string) []model.Data {
	result := make([]model.Data, 0, len(m))
	for k, v := range m {
		result = append(result, model.Data{
			Key:   k,
			Value: v,
		})
	}
	return result
}
