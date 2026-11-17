package model

type StoveTemperature struct {
	Num         int    `json:"num" bson:"num"`
	BsCode      string `json:"bsCode" bson:"bsCode"`
	Temperature int    `json:"temperature" bson:"temperature"`
}
