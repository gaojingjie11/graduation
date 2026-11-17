package service

import (
	"context"
	"errors"
	"fmt"
	"log"
	"reflect"
	"ruitong-new-service/global"
	"ruitong-new-service/model"
	"ruitong-new-service/observability"
	"ruitong-new-service/util"
	"runtime"
	"sort"
	"strings"

	mqtt "github.com/eclipse/paho.mqtt.golang"
	"github.com/gin-gonic/gin"
	"github.com/spf13/viper"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

type deviceService struct{}

var Device deviceService

func (d *deviceService) TopicInit() {
	//start为on可以订阅设备的topic，否则不订阅
	start := viper.GetString("start")
	if start != "on" && runtime.GOOS != "linux" {
		return
	}
	var devices []model.Device
	cur, err := global.DeviceColl.Find(context.TODO(), bson.M{})
	if err != nil {
		global.Log.Error(err.Error())
	}
	if err = cur.All(context.TODO(), &devices); err != nil {
		global.Log.Error(err.Error())
	}
	for _, device := range devices {
		Device.subscribeMqtt(&device)
	}
	log.Println("topic init")
}

// 订阅mqtt
func (d *deviceService) subscribeMqtt(device *model.Device) {
	// 订阅mqtt的topic
	if device.Type == "cems" {
		global.MqttClient.Subscribe(device.Topic, 1, func(_ mqtt.Client, message mqtt.Message) {
			observability.ObserveMQTTMessage()
			go ParseData.Cems(string(message.Payload()), message.Topic())
		})
	} else if device.Type == "dtu" {
		global.MqttClient.Subscribe(device.Topic, 1, func(_ mqtt.Client, message mqtt.Message) {
			observability.ObserveMQTTMessage()
			go ParseData.Json(string(message.Payload()))
		})
	}
}

// 退订mqtt
func (d *deviceService) disSubscribeMqtt(device *model.Device) {
	global.MqttClient.Unsubscribe(device.Topic)
}

func (d *deviceService) Add(device *model.Device) (any, error) {
	now := util.Now()
	device.CreateTime = now
	device.UpdateTime = now

	err := global.DeviceColl.FindOne(context.TODO(), bson.M{"code": device.Code}).Decode(&model.Device{})

	if !errors.Is(err, mongo.ErrNoDocuments) {
		// 不是“没查到”，而是其他错误
		return nil, errors.New("code重复")
	}

	insertResult, err := global.DeviceColl.InsertOne(context.Background(), device)
	if err != nil {
		global.Log.Error(err.Error())
		return nil, err
	}
	sort.Ints(device.TimeInterval)
	if device.Type == "dtu" {
		for _, timeInterval := range device.TimeInterval {
			err = global.Database[timeInterval].CreateCollection(context.TODO(), device.Code)
			if err != nil {
				global.Log.Error(err.Error())
				return nil, err
			}
			_, err = global.Database[timeInterval].Collection(device.Code).Indexes().CreateOne(
				context.TODO(),
				mongo.IndexModel{
					Keys: bson.M{"createTime": -1},
				},
			)
			if err != nil {
				global.Log.Error(err.Error())
				return nil, err
			}
			global.CollMap[timeInterval].Store(device.Code, global.Database[timeInterval].Collection(device.Code))
		}
	}

	d.subscribeMqtt(device)
	return insertResult.InsertedID, nil
}

func (d *deviceService) PaginationFind(page *util.Page, name, Type, id string) (any, error) {
	opts := page.GetOpts().SetSort(bson.D{{Key: "createTime", Value: 1}, {Key: "_id", Value: 1}})
	filter := bson.M{}
	if id != "" {
		oId, err := primitive.ObjectIDFromHex(id)
		if err != nil {
			global.Log.Error(err.Error())
			return nil, err
		}
		filter["group"] = oId
	}

	if name != "" {
		regexString := fmt.Sprintf(".*%v.*", name)
		filter["name"] = primitive.Regex{Pattern: regexString}
	}

	if Type != "" {
		filter["type"] = Type
	}

	cur, err := global.DeviceColl.Find(context.TODO(), filter, opts)
	if err != nil {
		global.Log.Error(err.Error())
		return nil, err
	}
	var devices []model.Device
	err = cur.All(context.TODO(), &devices)
	if err != nil {
		global.Log.Error(err.Error())
		return nil, err
	}

	count, err := global.DeviceColl.CountDocuments(context.TODO(), filter)
	if err != nil {
		global.Log.Error(err.Error())
		return nil, err
	}

	cur, err = global.GroupColl.Find(context.TODO(), bson.M{})
	if err != nil {
		global.Log.Error(err.Error())
		return nil, err
	}
	var groups []model.Group
	err = cur.All(context.TODO(), &groups)
	if err != nil {
		global.Log.Error(err.Error())
		return nil, err
	}
	moduleMap, err := d.visualizationMaps(devices)
	if err != nil {
		return nil, err
	}

	var resp []map[string]any
	for _, device := range devices {
		deviceMap := make(map[string]any)
		deviceMap["device"] = device
		deviceMap["visualizationUsages"] = buildVisualizationUsages(device, moduleMap)
		if device.Group == primitive.NilObjectID {
			deviceMap["group"] = "默认分组"
		} else {
			for _, group := range groups {
				if device.Group == group.Id {
					deviceMap["group"] = group.Name
					break
				}
			}
		}

		resp = append(resp, deviceMap)
	}

	return gin.H{
		"devices": resp,
		"count":   count,
	}, nil
}

func (d *deviceService) Update(device *model.Device) (any, error) {
	var DBDevice model.Device
	device.UpdateTime = util.Now()
	filter := bson.M{"_id": device.Id}
	err := global.DeviceColl.FindOne(context.TODO(), filter).Decode(&DBDevice)
	if err != nil {
		global.Log.Error(err.Error())
		return nil, err
	}
	device.CreateTime = DBDevice.CreateTime
	if device.Visualizations == nil {
		device.Visualizations = DBDevice.Visualizations
	}
	update := bson.M{"$set": device}
	sort.Ints(device.TimeInterval)
	global.DeviceColl.FindOneAndUpdate(context.TODO(), filter, update)
	if !reflect.DeepEqual(device.TimeInterval, DBDevice.TimeInterval) {
		for _, timeInterval := range DBDevice.TimeInterval {
			global.CollMap[timeInterval].Delete(DBDevice.Code)
		}
		for _, timeInterval := range device.TimeInterval {
			err = global.Database[timeInterval].CreateCollection(context.TODO(), device.Code)
			if err != nil {
				global.Log.Error(err.Error())
				return nil, err
			}
			_, err = global.Database[timeInterval].Collection(device.Code).Indexes().CreateOne(
				context.TODO(),
				mongo.IndexModel{
					Keys: bson.M{"createTime": -1},
				},
			)
			global.CollMap[timeInterval].Store(device.Code, global.Database[timeInterval].Collection(device.Code))
		}
	}
	return nil, nil
}

func (d *deviceService) GetVisualizations(id primitive.ObjectID) ([]model.DeviceVisualization, error) {
	var device model.Device
	if err := global.DeviceColl.FindOne(context.TODO(), bson.M{"_id": id}).Decode(&device); err != nil {
		return nil, err
	}
	if device.Visualizations == nil {
		return []model.DeviceVisualization{}, nil
	}
	return device.Visualizations, nil
}

func (d *deviceService) UpdateVisualizations(input *model.DeviceVisualizationsUpdate) error {
	if input.ID.IsZero() {
		return errors.New("设备ID不能为空")
	}
	var device model.Device
	if err := global.DeviceColl.FindOne(context.TODO(), bson.M{"_id": input.ID}).Decode(&device); err != nil {
		return err
	}
	existingIDs := make(map[string]struct{}, len(device.Visualizations))
	for _, item := range device.Visualizations {
		existingIDs[item.ModuleID] = struct{}{}
	}
	ids := make([]string, 0, len(input.Visualizations))
	cleaned := make([]model.DeviceVisualization, 0, len(input.Visualizations))
	seen := make(map[string]struct{}, len(input.Visualizations))
	for _, item := range input.Visualizations {
		item.ModuleID = strings.TrimSpace(item.ModuleID)
		if item.ModuleID == "" {
			return errors.New("可视化模块ID不能为空")
		}
		if _, ok := seen[item.ModuleID]; ok {
			continue
		}
		seen[item.ModuleID] = struct{}{}
		ids = append(ids, item.ModuleID)
		cleaned = append(cleaned, item)
	}
	if len(ids) > 0 {
		cursor, err := global.ProjectColl.Find(context.TODO(), bson.M{})
		if err != nil {
			return err
		}
		var projects []model.Project
		if err = cursor.All(context.TODO(), &projects); err != nil {
			return err
		}
		known := make(map[string]model.ProjectVisualizationModule)
		for _, project := range projects {
			for _, module := range project.Modules {
				known[module.Id] = module
			}
		}
		for _, id := range ids {
			module, ok := known[id]
			if !ok {
				return fmt.Errorf("可视化页面不存在: %s", id)
			}
			// A disabled page can remain on an existing device so that
			// editing unrelated device fields does not lose or reject old data.
			// New associations still must point to enabled catalog entries.
			if !module.Enabled {
				if _, existed := existingIDs[id]; !existed {
					return fmt.Errorf("可视化页面已停用: %s", id)
				}
			}
		}
	}
	_, err := global.DeviceColl.UpdateOne(context.TODO(), bson.M{"_id": input.ID}, bson.M{"$set": bson.M{"visualizations": cleaned}})
	return err
}

func (d *deviceService) visualizationMaps(devices []model.Device) (map[string]model.ProjectVisualizationModule, error) {
	ids := make([]string, 0)
	seen := make(map[string]struct{})
	for _, device := range devices {
		for _, item := range device.Visualizations {
			if item.ModuleID != "" {
				if _, ok := seen[item.ModuleID]; !ok {
					seen[item.ModuleID] = struct{}{}
					ids = append(ids, item.ModuleID)
				}
			}
		}
	}
	moduleMap := make(map[string]model.ProjectVisualizationModule)
	if len(ids) == 0 {
		return moduleMap, nil
	}
	cur, err := global.ProjectColl.Find(context.TODO(), bson.M{})
	if err != nil {
		return nil, err
	}
	var projects []model.Project
	if err = cur.All(context.TODO(), &projects); err != nil {
		return nil, err
	}
	for _, project := range projects {
		for _, module := range project.Modules {
			moduleMap[module.Id] = module
		}
	}
	return moduleMap, nil
}

func buildVisualizationUsages(device model.Device, modules map[string]model.ProjectVisualizationModule) []model.DeviceVisualizationUsage {
	result := make([]model.DeviceVisualizationUsage, 0, len(device.Visualizations))
	for _, item := range device.Visualizations {
		module, moduleOK := modules[item.ModuleID]
		if !moduleOK {
			continue
		}
		if !module.Enabled {
			continue
		}
		result = append(result, model.DeviceVisualizationUsage{
			ModuleID: item.ModuleID, ModuleName: module.Name, Enabled: true,
		})
	}
	return result
}

func (d *deviceService) Delete(device *model.Device) (any, error) {
	filter := bson.M{
		"_id": device.Id,
	}
	_, err := global.DeviceColl.DeleteOne(context.TODO(), filter)
	if err != nil {
		global.Log.Error(err.Error())
		return nil, err
	}
	if device.Type == "dtu" {
		opts := options.Count().SetLimit(1)
		for _, timeInterval := range device.TimeInterval {
			global.CollMap[timeInterval].Delete(device.Code)
			for _, database := range global.Database {
				collection := database.Collection(device.Code)
				count, err := collection.CountDocuments(context.TODO(), bson.M{}, opts)
				if err != nil {
					global.Log.Error(err.Error())
					return nil, err
				}
				if count == 0 {
					err = collection.Drop(context.TODO())
					if err != nil {
						global.Log.Error(err.Error())
						return nil, err
					}
				}
			}
		}
	} else if device.Type == "cems" {
		colls := []*mongo.Collection{
			global.CemsRealtimeColl,
			global.CemsMinuteColl,
			global.CemsHourColl,
			global.CemsDayColl,
		}

		filter := bson.M{
			"code": device.Code,
		}

		for _, coll := range colls {
			_, err := coll.DeleteMany(context.TODO(), filter)
			if err != nil {
				global.Log.Error(err.Error())
				return nil, err
			}
		}
	}
	d.disSubscribeMqtt(device)
	return nil, nil
}
