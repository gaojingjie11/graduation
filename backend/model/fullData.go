package model

import "go.mongodb.org/mongo-driver/bson/primitive"

type FullData struct {
	Id         primitive.ObjectID `bson:"_id,omitempty" json:"_id,omitempty"`
	Code       string             `bson:"code" json:"code"`
	Data       []Data             `bson:"data" json:"data"` //详细数据信息
	Signal     string             `bson:"signal" json:"signal"`
	CreateTime string             `bson:"createTime,omitempty" json:"createTime,omitempty"` //创建时间
}
