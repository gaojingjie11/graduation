package service

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
	"ruitong-new-service/global"
	"ruitong-new-service/model"
	"ruitong-new-service/util"
)

type visualizationService struct{}

var Visualization visualizationService

func (v *visualizationService) PlatformAll() ([]model.VisualizationPlatform, []model.VisualizationModule, error) {
	platformCursor, err := global.VisualizationPlatformColl.Find(context.TODO(), bson.M{}, options.Find().SetSort(bson.D{{Key: "sort", Value: 1}, {Key: "name", Value: 1}}))
	if err != nil {
		return nil, nil, err
	}
	var platforms []model.VisualizationPlatform
	if err = platformCursor.All(context.TODO(), &platforms); err != nil {
		return nil, nil, err
	}
	moduleCursor, err := global.VisualizationModuleColl.Find(context.TODO(), bson.M{}, options.Find().SetSort(bson.D{{Key: "sort", Value: 1}, {Key: "name", Value: 1}}))
	if err != nil {
		return nil, nil, err
	}
	var modules []model.VisualizationModule
	if err = moduleCursor.All(context.TODO(), &modules); err != nil {
		return nil, nil, err
	}
	return platforms, modules, nil
}

func (v *visualizationService) PlatformTree() ([]model.VisualizationTreeNode, error) {
	platformCursor, err := global.VisualizationPlatformColl.Find(context.TODO(), bson.M{}, options.Find().SetSort(bson.D{{Key: "sort", Value: 1}, {Key: "name", Value: 1}}))
	if err != nil {
		return nil, err
	}
	var platforms []model.VisualizationPlatform
	if err = platformCursor.All(context.TODO(), &platforms); err != nil {
		return nil, err
	}
	moduleCursor, err := global.VisualizationModuleColl.Find(context.TODO(), bson.M{"enabled": true}, options.Find().SetSort(bson.D{{Key: "sort", Value: 1}, {Key: "name", Value: 1}}))
	if err != nil {
		return nil, err
	}
	var modules []model.VisualizationModule
	if err = moduleCursor.All(context.TODO(), &modules); err != nil {
		return nil, err
	}

	children := make(map[string][]model.VisualizationTreeNode)
	for _, module := range modules {
		children[module.PlatformID] = append(children[module.PlatformID], model.VisualizationTreeNode{
			ID: module.ID, Label: module.Name, Type: "module",
		})
	}
	var tree []model.VisualizationTreeNode
	for _, platform := range platforms {
		if !platform.Enabled || len(children[platform.ID]) == 0 {
			continue
		}
		tree = append(tree, model.VisualizationTreeNode{
			ID: platform.ID, Label: platform.Name, Type: "platform", Disabled: true,
			Children: children[platform.ID],
		})
	}
	return tree, nil
}

func (v *visualizationService) AddPlatform(platform *model.VisualizationPlatform) error {
	if strings.TrimSpace(platform.Name) == "" {
		return errors.New("平台名称不能为空")
	}
	if strings.TrimSpace(platform.Code) == "" {
		return errors.New("平台编码不能为空")
	}
	platform.ID = strings.TrimSpace(platform.ID)
	if platform.ID == "" {
		platform.ID = platform.Code
	}
	_, err := global.VisualizationPlatformColl.InsertOne(context.TODO(), platform)
	if mongo.IsDuplicateKeyError(err) {
		return errors.New("平台编码或ID重复")
	}
	return err
}

func (v *visualizationService) UpdatePlatform(platform *model.VisualizationPlatform) error {
	if strings.TrimSpace(platform.ID) == "" || strings.TrimSpace(platform.Name) == "" {
		return errors.New("平台ID和名称不能为空")
	}
	_, err := global.VisualizationPlatformColl.UpdateOne(context.TODO(), bson.M{"_id": platform.ID}, bson.M{"$set": bson.M{
		"code": platform.Code, "name": platform.Name, "sort": platform.Sort, "remark": platform.Remark,
	}})
	return err
}

func (v *visualizationService) DisablePlatform(id string, enabled bool) error {
	if strings.TrimSpace(id) == "" {
		return errors.New("平台ID不能为空")
	}
	result, err := global.VisualizationPlatformColl.UpdateOne(context.TODO(), bson.M{"_id": id}, bson.M{"$set": bson.M{"enabled": enabled}})
	if err == nil && result.MatchedCount == 0 {
		return fmt.Errorf("平台不存在")
	}
	return err
}

// clearDeviceVisualizations removes references before a page or platform is deleted.
// Disabling only changes the catalog status; existing device references are kept for editing compatibility.
func (v *visualizationService) clearDeviceVisualizations(moduleIDs []string) error {
	if len(moduleIDs) == 0 {
		return nil
	}
	_, err := global.DeviceColl.UpdateMany(
		context.TODO(),
		bson.M{"visualizations.moduleId": bson.M{"$in": moduleIDs}},
		bson.M{
			"$pull": bson.M{"visualizations": bson.M{"moduleId": bson.M{"$in": moduleIDs}}},
			"$set":  bson.M{"updateTime": util.Now()},
		},
	)
	return err
}

func (v *visualizationService) DeletePlatform(id string) error {
	id = strings.TrimSpace(id)
	if id == "" {
		return errors.New("平台ID不能为空")
	}
	var platform model.VisualizationPlatform
	if err := global.VisualizationPlatformColl.FindOne(context.TODO(), bson.M{"_id": id}).Decode(&platform); err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			return errors.New("平台不存在")
		}
		return err
	}

	cursor, err := global.VisualizationModuleColl.Find(context.TODO(), bson.M{"platformId": id}, options.Find().SetProjection(bson.M{"_id": 1}))
	if err != nil {
		return err
	}
	var modules []model.VisualizationModule
	if err = cursor.All(context.TODO(), &modules); err != nil {
		return err
	}
	moduleIDs := make([]string, 0, len(modules))
	for _, module := range modules {
		moduleIDs = append(moduleIDs, module.ID)
	}
	if err = v.clearDeviceVisualizations(moduleIDs); err != nil {
		return fmt.Errorf("清理平台设备关联失败: %w", err)
	}
	if _, err = global.VisualizationModuleColl.DeleteMany(context.TODO(), bson.M{"platformId": id}); err != nil {
		return err
	}
	_, err = global.VisualizationPlatformColl.DeleteOne(context.TODO(), bson.M{"_id": id})
	return err
}

func (v *visualizationService) AddModule(module *model.VisualizationModule) error {
	if err := validateModule(module); err != nil {
		return err
	}
	if module.ID == "" {
		module.ID = module.Code
	}
	_, err := global.VisualizationModuleColl.InsertOne(context.TODO(), module)
	if mongo.IsDuplicateKeyError(err) {
		return errors.New("模块编码或ID重复")
	}
	return err
}

func (v *visualizationService) UpdateModule(module *model.VisualizationModule) error {
	if strings.TrimSpace(module.ID) == "" {
		return errors.New("模块ID不能为空")
	}
	if err := validateModule(module); err != nil {
		return err
	}
	_, err := global.VisualizationModuleColl.UpdateOne(context.TODO(), bson.M{"_id": module.ID}, bson.M{"$set": bson.M{
		"platformId": module.PlatformID, "parentModuleId": module.ParentModuleID, "code": module.Code,
		"name": module.Name, "route": module.Route, "sort": module.Sort, "remark": module.Remark,
	}})
	return err
}

func (v *visualizationService) DisableModule(id string, enabled bool) error {
	if strings.TrimSpace(id) == "" {
		return errors.New("模块ID不能为空")
	}
	result, err := global.VisualizationModuleColl.UpdateOne(context.TODO(), bson.M{"_id": id}, bson.M{"$set": bson.M{"enabled": enabled}})
	if err == nil && result.MatchedCount == 0 {
		return errors.New("模块不存在")
	}
	return err
}

func (v *visualizationService) DeleteModule(id string) error {
	id = strings.TrimSpace(id)
	if id == "" {
		return errors.New("页面ID不能为空")
	}
	var module model.VisualizationModule
	if err := global.VisualizationModuleColl.FindOne(context.TODO(), bson.M{"_id": id}).Decode(&module); err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			return errors.New("页面不存在")
		}
		return err
	}
	if err := v.clearDeviceVisualizations([]string{id}); err != nil {
		return fmt.Errorf("清理页面设备关联失败: %w", err)
	}
	_, err := global.VisualizationModuleColl.DeleteOne(context.TODO(), bson.M{"_id": id})
	return err
}

func validateModule(module *model.VisualizationModule) error {
	if strings.TrimSpace(module.PlatformID) == "" || strings.TrimSpace(module.Name) == "" || strings.TrimSpace(module.Code) == "" {
		return errors.New("模块所属平台、编码和名称不能为空")
	}
	var platform model.VisualizationPlatform
	if err := global.VisualizationPlatformColl.FindOne(context.TODO(), bson.M{"_id": module.PlatformID}).Decode(&platform); err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			return errors.New("所属平台不存在")
		}
		return err
	}
	return nil
}
