package thesis

import (
	"bytes"
	"fmt"
	"html/template"
	"strings"
)

type mailMessage struct {
	subject, text, html string
}

type mailCard struct {
	Category, Title, Summary, Code, Account, Severity, Device, OccurredAt, Link, LinkText string
	Critical                                                                              bool
}

var mailCardTemplate = template.Must(template.New("industrial-mail").Parse(`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<style>
@media (prefers-color-scheme:dark) {
  .canvas {background:#111923!important}
  .panel {background:#1a2533!important;border-color:#314256!important;color:#edf3fb!important}
  .subtle {color:#bdcadd!important}
  .inset {background:#202e3f!important;color:#edf3fb!important}
  .code {background:#203952!important;color:#9acaff!important}
  .badge-body {background:#25394c!important;color:#edf3fb!important}
  .badge-slot {background:#43566d!important}
}
</style>
</head>
<body class="canvas" style="margin:0;background:#eef2f6;font:15px/1.65 -apple-system,BlinkMacSystemFont,'Microsoft YaHei',sans-serif;color:#192433">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:28px 12px">
<table class="panel" role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border:1px solid #dce3ed;border-radius:18px;color:#192433;text-align:left">
{{if .Code}}
<tr><td align="center" style="padding:19px 18px 0">
  <div style="width:44px;height:17px;background:#395672;border-radius:7px 7px 0 0"></div>
  <table class="badge-body" role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:420px;background:#f3f7fb;border:1px solid #d6e0eb;border-radius:22px;text-align:left;color:#192433">
    <tr><td align="center" style="padding:12px 20px"><div class="badge-slot" style="width:62px;height:9px;border-radius:8px;background:#d6e1eb"></div></td></tr>
    <tr><td style="padding:7px 22px 17px;border-bottom:1px solid #d6e1eb">
      <span style="display:inline-block;background:#345875;color:#fff;padding:6px 10px;border-radius:9px;font-size:15px;font-weight:700">热轧智维</span>
      <h1 style="margin:10px 0 0;font-size:23px;line-height:1.3">邮箱验证工牌</h1>
    </td></tr>
    <tr><td style="padding:15px 22px 22px">
      <div class="subtle" style="color:#5e7087;font-size:14px">登录账号</div>
      <div style="font-size:20px;font-weight:680;overflow-wrap:anywhere">{{.Account}}</div>
      <div class="subtle" style="padding:12px 0 6px;color:#5e7087;font-size:14px">绑定验证码</div>
      <div class="code" style="padding:10px 8px;text-align:center;border-radius:12px;background:#e8f2ff;color:#005ec4;font:700 35px/1.35 monospace;letter-spacing:.18em">{{.Code}}</div>
      <p class="subtle" style="margin:9px 0 0;color:#5e7087;font-size:14px">10 分钟内有效，请勿分享验证码。</p>
    </td></tr>
  </table>
  <div style="padding:11px 0 23px"><a href="{{.Link}}" style="display:inline-block;background:#0071e3;color:#fff;padding:10px 16px;border-radius:9px;text-decoration:none;font-weight:650">{{.LinkText}}</a></div>
</td></tr>
{{else}}
<tr><td style="padding:24px 26px 0;font-size:17px;font-weight:700">热轧智维</td></tr>
<tr><td class="subtle" style="padding:4px 26px 15px;color:#5e7087;font-size:14px">{{.Category}}</td></tr>
<tr><td style="padding:0 26px 23px">
  <h1 style="margin:0 0 10px;font-size:25px;line-height:1.35">{{.Title}}</h1>
  {{if .Summary}}<p class="subtle" style="margin:0 0 16px;color:#5e7087">{{.Summary}}</p>{{end}}
  {{if .Device}}<table class="inset" aria-label="告警信息" width="100%" cellspacing="0" cellpadding="0" style="background:#f3f6f9;color:#192433;border-radius:12px;text-align:left">
    <tr><th scope="row" style="width:6em;padding:10px 12px 2px">设备</th><td style="padding:10px 12px 2px">{{.Device}}</td></tr>
    <tr><th scope="row" style="padding:4px 12px">发生时间</th><td style="padding:4px 12px">{{.OccurredAt}}</td></tr>
    <tr><th scope="row" style="padding:2px 12px 10px">等级</th><td style="padding:2px 12px 10px"><strong style="color:{{if .Critical}}#c23e41{{else}}#a65f17{{end}}">{{.Severity}}</strong></td></tr>
  </table>{{end}}
  <p style="margin:19px 0 8px"><a href="{{.Link}}" style="display:inline-block;background:#0071e3;color:#fff;padding:10px 16px;border-radius:9px;text-decoration:none;font-weight:650">{{.LinkText}}</a></p>
  <p class="subtle" style="margin:0;font-size:13px;color:#5e7087;overflow-wrap:anywhere"><a href="{{.Link}}" style="color:inherit">{{.Link}}</a></p>
</td></tr>
{{end}}
</table>
</td></tr></table>
</body>
</html>`))

func renderMail(subject, text string, card mailCard) (mailMessage, error) {
	var html bytes.Buffer
	if err := mailCardTemplate.Execute(&html, card); err != nil {
		return mailMessage{}, err
	}
	return mailMessage{subject: subject, text: text, html: html.String()}, nil
}

func (s *AlertEmail) verificationMail(account, code string) (mailMessage, error) {
	link := s.linkBase.JoinPath("profile").String()
	text := fmt.Sprintf("登录账号  %s\n验证码为 %s，10 分钟内有效。请勿分享验证码。\n\n打开个人中心  %s\n", account, code, link)
	return renderMail("热轧智维 · 邮箱绑定验证码", text, mailCard{
		Category: "账号安全", Title: "验证邮箱", Summary: "请在个人中心输入以下验证码完成绑定。",
		Code: code, Account: account, Link: link, LinkText: "打开个人中心",
	})
}

func (s *AlertEmail) content(alert Alert) (mailMessage, error) {
	severity := "预警"
	if alert.Severity == "critical" {
		severity = "严重"
	}
	link := s.linkBase.JoinPath("alerts", alert.ID).String()
	occurredAt := alert.OccurredAt.In(liveZone).Format("2006-01-02 15:04") + "（UTC+8）"
	device := alert.DeviceName + " (" + alert.DeviceCode + ")"
	lines := []string{alert.Title, "", "设备  " + device, "发生时间  " + occurredAt, "等级  " + severity}
	if alert.Action != "" {
		lines = append(lines, "现场核查  "+alert.Action)
	}
	lines = append(lines, "", "打开告警详情  "+link)
	return renderMail("【设备告警 · "+severity+"】"+alert.Title, strings.Join(lines, "\n"), mailCard{
		Category: "设备告警", Title: alert.Title, Summary: alert.Action,
		Severity: severity, Critical: alert.Severity == "critical", Device: device, OccurredAt: occurredAt,
		Link: link, LinkText: "查看告警详情",
	})
}
