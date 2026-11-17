package initiallize

func Init() {
	TimezoneInit()

	InitPrometheus()

	ViperInit()

	MongoInit()

	ZapInit()

	RedisInit()

	MqttInit()

	MinioInit()

	go TimeTaskInit()
}
