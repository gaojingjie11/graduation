package service

import (
	"context"
	"errors"
	"go.mongodb.org/mongo-driver/bson"
	"go.uber.org/zap"
	"ruitong-new-service/global"
	"ruitong-new-service/model"
)

type bslhService struct {
}

var BslhSvc bslhService

func (s bslhService) Add(m []model.Bslh) error {
	//清空数据库
	if _, err := global.BslhColl.DeleteMany(context.Background(), bson.M{}); err != nil {
		zap.L().Error("清空焙烧对应炉号集合失败", zap.Error(err))
		return err
	}
	// 手动转换 []model.Bslh -> []interface{}
	docs := make([]interface{}, len(m))
	for i, v := range m {
		docs[i] = v
	}

	_, err := global.BslhColl.InsertMany(context.Background(), docs)
	if err != nil {
		zap.L().Error("插入焙烧对应炉号失败", zap.Error(err))
		return err
	}
	return nil
}
func (s bslhService) GetAll() (any, error) {
	cursor, err := global.BslhColl.Find(context.TODO(), bson.M{})
	if err != nil {
		return nil, errors.New("查询焙烧对应炉号失败")
	}
	// 解码查询结果到 []model.Bslh
	var results []model.Bslh
	if err := cursor.All(context.TODO(), &results); err != nil {
		return nil, errors.New("解码焙烧对应炉号结果失败")
	}
	return results, nil
}
