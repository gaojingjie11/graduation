package model

import "go.mongodb.org/mongo-driver/bson/primitive"

type VisualizationPlatform struct {
	ID      string `bson:"_id,omitempty" json:"id,omitempty"`
	Code    string `bson:"code" json:"code"`
	Name    string `bson:"name" json:"name"`
	Enabled bool   `bson:"enabled" json:"enabled"`
	Sort    int    `bson:"sort" json:"sort"`
	Remark  string `bson:"remark,omitempty" json:"remark,omitempty"`
}

type VisualizationModule struct {
	ID             string `bson:"_id,omitempty" json:"id,omitempty"`
	PlatformID     string `bson:"platformId" json:"platformId"`
	ParentModuleID string `bson:"parentModuleId,omitempty" json:"parentModuleId,omitempty"`
	Code           string `bson:"code" json:"code"`
	Name           string `bson:"name" json:"name"`
	Route          string `bson:"route,omitempty" json:"route,omitempty"`
	Enabled        bool   `bson:"enabled" json:"enabled"`
	Sort           int    `bson:"sort" json:"sort"`
	Remark         string `bson:"remark,omitempty" json:"remark,omitempty"`
}

type VisualizationTreeNode struct {
	ID       string                  `json:"id"`
	Label    string                  `json:"label"`
	Type     string                  `json:"type"`
	Disabled bool                    `json:"disabled,omitempty"`
	Children []VisualizationTreeNode `json:"children,omitempty"`
}

type DeviceVisualizationUsage struct {
	ModuleID     string `json:"moduleId"`
	ModuleName   string `json:"moduleName"`
	PlatformName string `json:"platformName"`
	Alias        string `json:"alias,omitempty"`
	Enabled      bool   `json:"enabled"`
}

type DeviceVisualizationsUpdate struct {
	ID             primitive.ObjectID    `json:"id" bson:"_id"`
	Visualizations []DeviceVisualization `json:"visualizations" bson:"visualizations"`
}
