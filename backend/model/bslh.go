package model

import "go.mongodb.org/mongo-driver/bson/primitive"

type Bslh struct {
	Id     primitive.ObjectID `json:"id" bson:"_id,omitempty"`
	BsCode string             `json:"bsCode" bson:"bsCode"`
	Num    int                `json:"num" bson:"num"`
}
