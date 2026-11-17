package service

import (
	"context"
	"fmt"
	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"ruitong-new-service/global"
	"ruitong-new-service/model"
	"ruitong-new-service/util"
)

type projectService struct {
}

var Project projectService

func (p *projectService) Update(project *model.Project) (any, error) {
	var existing model.Project
	if err := global.ProjectColl.FindOne(context.TODO(), bson.M{"_id": project.Id}).Decode(&existing); err != nil {
		global.Log.Error(err.Error())
		return nil, err
	}
	if project.Modules != nil {
		if err := validateModuleIDs(project.Modules); err != nil {
			return nil, err
		}
		if err := p.clearDeviceVisualizations(removedModuleIDs(existing.Modules, project.Modules)); err != nil {
			return nil, err
		}
	}
	update := bson.M{"name": project.Name, "image": project.Image, "url": project.Url}
	if project.Modules != nil {
		update["modules"] = project.Modules
	}
	_, err := global.ProjectColl.UpdateOne(context.TODO(), bson.M{"_id": project.Id}, bson.M{"$set": update})
	if err != nil {
		global.Log.Error(err.Error())
		return nil, err
	}
	return nil, nil
}

func (p *projectService) Get(page *util.Page, url string) (any, error) {
	opts := page.GetOpts()
	var projects []model.Project
	var filter bson.M
	if url != "" {
		regexString := fmt.Sprintf(".*%v.*", url)
		filter = bson.M{"url": primitive.Regex{Pattern: regexString}}
	}

	cur, err := global.ProjectColl.Find(context.TODO(), filter, opts)
	if err != nil {
		global.Log.Error(err.Error())
		return nil, err
	}
	err = cur.All(context.TODO(), &projects)
	if err != nil {
		global.Log.Error(err.Error())
		return nil, err
	}

	count, err := global.ProjectColl.CountDocuments(context.TODO(), filter)
	if err != nil {
		return nil, err
	}
	return gin.H{
		"projects": projects,
		"count":    count,
	}, nil
}

func (p *projectService) Add(project *model.Project) (any, error) {
	if err := validateModuleIDs(project.Modules); err != nil {
		return nil, err
	}
	_, err := global.ProjectColl.InsertOne(context.TODO(), project)
	if err != nil {
		global.Log.Error(err.Error())
		return nil, err
	}
	return nil, nil
}

func validateModuleIDs(modules []model.ProjectVisualizationModule) error {
	seen := make(map[string]struct{}, len(modules))
	for _, module := range modules {
		if module.Id == "" {
			return fmt.Errorf("可视化页面ID不能为空")
		}
		if _, ok := seen[module.Id]; ok {
			return fmt.Errorf("可视化页面ID重复: %s", module.Id)
		}
		seen[module.Id] = struct{}{}
	}
	return nil
}

func (p *projectService) Delete(project *model.Project) (any, error) {
	var existing model.Project
	if err := global.ProjectColl.FindOne(context.TODO(), bson.M{"_id": project.Id}).Decode(&existing); err != nil {
		global.Log.Error(err.Error())
		return nil, err
	}
	if err := p.clearDeviceVisualizations(moduleIDs(existing.Modules)); err != nil {
		return nil, err
	}
	_, err := global.ProjectColl.DeleteOne(context.TODO(), bson.M{"_id": project.Id})
	if err != nil {
		global.Log.Error(err.Error())
		return nil, err
	}
	return nil, nil
}

func removedModuleIDs(previous, next []model.ProjectVisualizationModule) []string {
	kept := make(map[string]struct{}, len(next))
	for _, module := range next {
		kept[module.Id] = struct{}{}
	}
	removed := make([]string, 0)
	seen := make(map[string]struct{})
	for _, module := range previous {
		if module.Id == "" {
			continue
		}
		if _, ok := kept[module.Id]; !ok {
			if _, duplicate := seen[module.Id]; duplicate {
				continue
			}
			seen[module.Id] = struct{}{}
			removed = append(removed, module.Id)
		}
	}
	return removed
}

func moduleIDs(modules []model.ProjectVisualizationModule) []string {
	ids := make([]string, 0, len(modules))
	seen := make(map[string]struct{}, len(modules))
	for _, module := range modules {
		if module.Id == "" {
			continue
		}
		if _, ok := seen[module.Id]; ok {
			continue
		}
		seen[module.Id] = struct{}{}
		ids = append(ids, module.Id)
	}
	return ids
}

func (p *projectService) clearDeviceVisualizations(ids []string) error {
	if len(ids) == 0 {
		return nil
	}
	_, err := global.DeviceColl.UpdateMany(context.TODO(),
		bson.M{"visualizations.moduleId": bson.M{"$in": ids}},
		bson.M{"$pull": bson.M{"visualizations": bson.M{"moduleId": bson.M{"$in": ids}}}, "$set": bson.M{"updateTime": util.Now()}})
	if err != nil {
		global.Log.Error(err.Error())
		return fmt.Errorf("清理设备可视化页面关联失败: %w", err)
	}
	return nil
}
