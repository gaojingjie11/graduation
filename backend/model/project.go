package model

import "go.mongodb.org/mongo-driver/bson/primitive"

type Project struct {
	Id      primitive.ObjectID           `json:"id,omitempty" bson:"_id,omitempty"`
	Name    string                       `json:"name" bson:"name"`
	Image   string                       `json:"image" bson:"image"`
	Url     string                       `json:"url" bson:"url"`
	Modules []ProjectVisualizationModule `json:"modules,omitempty" bson:"modules,omitempty"`
}

// ProjectVisualizationModule is a page entry maintained inside the existing
// platform document. Its Id remains stable while the display name can change.
type ProjectVisualizationModule struct {
	Id      string `json:"id" bson:"id"`
	Name    string `json:"name" bson:"name"`
	Route   string `json:"route,omitempty" bson:"route,omitempty"`
	Enabled bool   `json:"enabled" bson:"enabled"`
}
