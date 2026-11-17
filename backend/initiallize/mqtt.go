package initiallize

import (
	"encoding/json"
	"fmt"
	"ruitong-new-service/global"
	"ruitong-new-service/model"
	"ruitong-new-service/observability"
	"ruitong-new-service/service"
	"runtime"
	"strconv"
	"strings"
	"time"

	mqtt "github.com/eclipse/paho.mqtt.golang"
	"github.com/spf13/viper"
)

func MqttInit() {
	id := viper.GetString("mqtt.id")
	bridgeId := viper.GetString("bridgemqtt.id")
	if runtime.GOOS != "linux" {
		id = "11ruitong22"
		bridgeId = "11devruitong"
	}

	mqttClientInit(id, &global.MqttClient)
	mqttBridgePubClientInit(bridgeId)
	go service.Param.ParamPublish()
}

func mqttClientInit(id string, client *mqtt.Client) {
	//配置
	address := viper.GetString("mqtt.address")
	port := viper.GetString("mqtt.port")
	url := "tcp://" + address + ":" + port
	account := viper.GetString("mqtt.account")
	password := viper.GetString("mqtt.password")
	//设置地址用户名和密码
	clientOptions := mqtt.NewClientOptions().AddBroker(url).SetUsername(account).SetPassword(password)
	//设置客户端id
	clientOptions.SetClientID(id)
	//掉线后不清除session
	clientOptions.SetCleanSession(false)
	//设置自动重连
	clientOptions.SetAutoReconnect(true)
	//设置处理函数
	clientOptions.OnConnect = func(client mqtt.Client) {
		observability.MQTTConnected.WithLabelValues("main").Set(1)
		global.Log.Info("mqttClient," + id + "与服务端建立连接成功！")
		service.Device.TopicInit()
	}
	clientOptions.OnConnectionLost = func(client mqtt.Client, err error) {
		observability.MQTTConnected.WithLabelValues("main").Set(0)
		observability.MQTTDisconnects.WithLabelValues("main").Inc()
		global.Log.Error("mqttClient," + id + "与服务端断开连接: " + err.Error())
	}
	clientOptions.OnReconnecting = func(client mqtt.Client, options *mqtt.ClientOptions) {
		observability.MQTTConnected.WithLabelValues("main").Set(0)
		observability.MQTTReconnectAttempts.WithLabelValues("main").Inc()
		global.Log.Info("mqttClient," + id + "重连...")
	}

	*client = mqtt.NewClient(clientOptions) //客户端建立
	//客户端连接判断
	if token := (*client).Connect(); token.WaitTimeout(time.Duration(60)*time.Second) && token.Wait() && token.Error() != nil {
		global.Log.Error(token.Error().Error() + "mqtt")
	}
}

func mqttBridgePubClientInit(id string) {
	address := viper.GetString("bridgemqtt.address")
	port := viper.GetString("bridgemqtt.port")
	url := "tcp://" + address + ":" + port
	account := viper.GetString("bridgemqtt.account")
	password := viper.GetString("bridgemqtt.password")
	//设置地址用户名和密码
	clientOptions := mqtt.NewClientOptions().AddBroker(url).SetUsername(account).SetPassword(password)
	//设置客户端id
	clientOptions.SetClientID(id)
	//掉线后不清除session
	clientOptions.SetCleanSession(false)
	//设置自动重连
	clientOptions.SetAutoReconnect(true)
	//设置处理函数
	clientOptions.OnConnect = func(client mqtt.Client) {
		observability.MQTTConnected.WithLabelValues("bridge").Set(1)
		global.Log.Info("mqttClient," + "桥接mqtt" + "与服务端建立连接成功！")
		//start为on可以订阅设备的topic，否则不订阅
		start := viper.GetString("start")
		if start != "on" && runtime.GOOS != "linux" {
			return
		}
		// 这里改为调用合并后的订阅函数，解决订阅冲突问题
		forwardCemsDataCombined()
	}
	clientOptions.OnConnectionLost = func(client mqtt.Client, err error) {
		observability.MQTTConnected.WithLabelValues("bridge").Set(0)
		observability.MQTTDisconnects.WithLabelValues("bridge").Inc()
		global.Log.Error("mqttClient," + "桥接mqtt" + "与服务端断开连接: " + err.Error())
	}
	clientOptions.OnReconnecting = func(client mqtt.Client, options *mqtt.ClientOptions) {
		observability.MQTTConnected.WithLabelValues("bridge").Set(0)
		observability.MQTTReconnectAttempts.WithLabelValues("bridge").Inc()
		global.Log.Info("mqttClient," + "桥接mqtt" + "重连...")
	}

	global.MqttBridgeClient = mqtt.NewClient(clientOptions) //客户端建立
	//客户端连接判断
	if token := global.MqttBridgeClient.Connect(); token.WaitTimeout(60*time.Second) && token.Wait() && token.Error() != nil {
		global.Log.Error("bridgePubClient连接失败: " + token.Error().Error())
	}
}

// 合并后的函数：同时处理分钟和小时数据，避免同一个 Topic 订阅冲突
func forwardCemsDataCombined() {
	if global.MqttBridgeClient == nil {
		return
	}
	topics := map[string]byte{
		"rt-beis-CEMS":   1,
		"rt-smh-CEMS":    1,
		"rt-sdy-CEMS":    1,
		"cdcems20260726": 1,
		"sh1":            1,
	}

	global.MqttBridgeClient.SubscribeMultiple(topics, func(client mqtt.Client, message mqtt.Message) {
		topicRaw := message.Topic()
		payload := string(message.Payload())

		// --- 1. 尝试按 "分钟数据" (processData) 处理 ---
		var topicMin string
		if topicRaw == "rt-beis-CEMS" {
			topicMin = "rtbsCEMSM"
		} else if topicRaw == "rt-smh-CEMS" {
			topicMin = "rtsmhCEMSM"
		} else if topicRaw == "rt-sdy-CEMS" {
			topicMin = "rtsdyCEMSM"
		} else if topicRaw == "cdcems20260726" {
			topicMin = "cdbsCEMSM"
		} else if topicRaw == "sh1" {
			topicMin = "sh1M"
		}

		dataMin := processData(payload, topicMin)
		if dataMin != nil {
			bytes, err := json.Marshal(dataMin)
			if err == nil {
				client.Publish(topicMin, 1, false, bytes)
			}
			return // 匹配到分钟报文，处理完直接返回
		}

		// --- 2. 尝试按 "小时数据" (processDataHour) 处理 ---
		var topicHour string
		if topicRaw == "rt-beis-CEMS" {
			topicHour = "rtbsCEMSH"
		} else if topicRaw == "rt-smh-CEMS" {
			topicHour = "rtsmhCEMSH"
		} else if topicRaw == "rt-sdy-CEMS" {
			topicHour = "rtsdyCEMSH"
		} else if topicRaw == "cdcems20260726" {
			topicHour = "cdbsCEMSH"
		} else if topicRaw == "sh1" {
			topicHour = "sh1H"
		}

		dataHour := processDataHour(payload, topicHour)
		if dataHour != nil {
			bytes, err := json.Marshal(dataHour)
			if err == nil {
				client.Publish(topicHour, 1, false, bytes)
			}
			return // 匹配到小时报文，处理完直接返回
		}
	})
}

func processDataHour(s string, code string) any {
	defer func() {
		if err := recover(); err != nil {
			global.Log.Error(fmt.Sprintf("小时数据解析转发错误: %v 原始数据: %s", err, s))
		}
	}()

	allowKeys := map[string]bool{
		"a21026-Avg": true, "a21002-Avg": true, "a34013-Avg": true, "a19001-Avg": true,
	}

	keyMapping := map[string]string{
		"a21026-Avg": "SO2", "a21002-Avg": "NOx", "a34013-Avg": "PM", "a19001-Avg": "O2",
	}
	switch code {
	case "cdbsCEMSH":
		allowKeys["a00000-Avg"] = true
		allowKeys["a01011-Avg"] = true
		allowKeys["a01012-Avg"] = true
		allowKeys["a01014-Avg"] = true
		keyMapping["a00000-Avg"] = "废气"
		keyMapping["a01011-Avg"] = "流速"
		keyMapping["a01012-Avg"] = "温度"
		keyMapping["a01014-Avg"] = "湿度"
	case "sh1H":
		allowKeys = map[string]bool{
			"01-Avg": true, "02-Avg": true, "03-Avg": true, "S01-Avg": true,
			"B02-Avg": true, "S02-Avg": true, "S03-Avg": true, "S05-Avg": true,
		}
		keyMapping = map[string]string{
			"01-Avg": "PM", "02-Avg": "SO2", "03-Avg": "NOx", "S01-Avg": "O2",
			"B02-Avg": "废气", "S02-Avg": "流速", "S03-Avg": "温度", "S05-Avg": "湿度",
		}
	}

	if len(s) < 2 || s[0:2] != "##" {
		return nil
	}

	var signal string
	var datas []model.Data
	parts := strings.Split(s, "&&")
	if len(parts) < 2 {
		return nil
	}
	kvlist := strings.Split(parts[0], ";")
	for _, kv := range kvlist {
		kvPart := strings.Split(kv, "=")
		if len(kvPart) == 2 && kvPart[0] == "CN" {
			signal = kvPart[1]
			break
		}
	}
	if signal != "2061" {
		return nil
	}

	units := strings.Split(parts[1], ";")
	for _, unit := range units {
		kvlist := strings.Split(unit, ",")
		for _, kv := range kvlist {
			kvPart := strings.Split(kv, "=")
			if len(kvPart) < 2 || kvPart[0] == "DataTime" || strings.Contains(kvPart[0], "Flag") {
				continue
			}
			if ok := allowKeys[kvPart[0]]; ok {
				datas = append(datas, model.Data{Key: kvPart[0], Value: kvPart[1]})
			}
		}
	}

	finalDataMap := make(map[string]any)
	for _, item := range datas {
		value := formatToTwoDeceimal(item.Value)
		if shortKey, ok := keyMapping[item.Key]; ok {
			finalDataMap[shortKey] = value
		} else {
			finalDataMap[item.Key] = value
		}
	}
	return jsonType{DeviceCode: code, Data: finalDataMap}
}

func processData(s string, code string) any {
	defer func() {
		if err := recover(); err != nil {
			global.Log.Error(fmt.Sprintf("分钟数据解析转发错误: %v 原始数据: %s", err, s))
		}
	}()

	allowKeys := map[string]bool{
		"a21026-Avg": true, "a21002-Avg": true, "a34013-Avg": true, "a19001-Avg": true,
	}

	keyMapping := map[string]string{
		"a21026-Avg": "SO2", "a21002-Avg": "NOx", "a34013-Avg": "PM", "a19001-Avg": "O2",
	}
	switch code {
	case "cdbsCEMSM":
		allowKeys["a00000-Avg"] = true
		allowKeys["a01011-Avg"] = true
		allowKeys["a01012-Avg"] = true
		allowKeys["a01014-Avg"] = true
		keyMapping["a00000-Avg"] = "废气"
		keyMapping["a01011-Avg"] = "流速"
		keyMapping["a01012-Avg"] = "温度"
		keyMapping["a01014-Avg"] = "湿度"
	case "sh1M":
		allowKeys = map[string]bool{
			"01-Avg": true, "02-Avg": true, "03-Avg": true, "S01-Avg": true,
			"B02-Avg": true, "S02-Avg": true, "S03-Avg": true, "S05-Avg": true,
		}
		keyMapping = map[string]string{
			"01-Avg": "PM", "02-Avg": "SO2", "03-Avg": "NOx", "S01-Avg": "O2",
			"B02-Avg": "废气", "S02-Avg": "流速", "S03-Avg": "温度", "S05-Avg": "湿度",
		}
	}

	if len(s) < 2 || s[0:2] != "##" {
		return nil
	}

	var signal string
	var datas []model.Data
	parts := strings.Split(s, "&&")
	if len(parts) < 2 {
		return nil
	}
	kvlist := strings.Split(parts[0], ";")
	for _, kv := range kvlist {
		kvPart := strings.Split(kv, "=")
		if len(kvPart) == 2 && kvPart[0] == "CN" {
			signal = kvPart[1]
			break
		}
	}
	if signal != "2051" {
		return nil
	}

	units := strings.Split(parts[1], ";")
	for _, unit := range units {
		kvlist := strings.Split(unit, ",")
		for _, kv := range kvlist {
			kvPart := strings.Split(kv, "=")
			if len(kvPart) < 2 || kvPart[0] == "DataTime" || strings.Contains(kvPart[0], "Flag") {
				continue
			}
			if ok := allowKeys[kvPart[0]]; ok {
				datas = append(datas, model.Data{Key: kvPart[0], Value: kvPart[1]})
			}
		}
	}

	finalDataMap := make(map[string]any)
	for _, item := range datas {
		value := formatToTwoDeceimal(item.Value)
		if shortKey, ok := keyMapping[item.Key]; ok {
			finalDataMap[shortKey] = value
		} else {
			finalDataMap[item.Key] = value
		}
	}
	return jsonType{DeviceCode: code, Data: finalDataMap}
}

func formatToTwoDeceimal(s string) string {
	value, err := strconv.ParseFloat(strings.TrimSpace(s), 64)
	if err != nil {
		global.Log.Error(err.Error())
		return "0.00"
	}
	return fmt.Sprintf("%.2f", value)
}

type jsonType struct {
	DeviceCode string         `json:"did"`
	Data       map[string]any `json:"data"`
}
