package mail

import (
	"bytes"
	htmltpl "html/template"
	texttpl "text/template"
)

var htmlTpl = htmltpl.Must(htmltpl.New("mail").Parse(`<!doctype html>
<html lang="vi"><body style="font-family:sans-serif;line-height:1.5">
<p>Xin chào {{.Name}},</p>
<p>{{.Intro}}</p>
<p><a href="{{.Link}}">{{.Action}}</a></p>
<p>Nếu nút không hoạt động, hãy mở liên kết này: <br>{{.Link}}</p>
<p>{{.Outro}}</p>
<p>Monarch</p>
</body></html>`))

var textTpl = texttpl.Must(texttpl.New("mail").Parse(`Xin chào {{.Name}},

{{.Intro}}

{{.Link}}

{{.Outro}}

Monarch
`))

type content struct {
	Name, Link, Intro, Action, Outro string
}

func render(subject string, c content) Message {
	var t, h bytes.Buffer
	// Templates are static and fields are strings; execution cannot fail.
	_ = textTpl.Execute(&t, c)
	_ = htmlTpl.Execute(&h, c)
	return Message{Subject: subject, Text: t.String(), HTML: h.String()}
}

// VerifyEmail builds the email-verification message. To is left for the caller.
func VerifyEmail(displayName, link string) Message {
	return render("Xác minh email Monarch", content{
		Name:   displayName,
		Link:   link,
		Intro:  "Cảm ơn bạn đã đăng ký Monarch. Vui lòng xác minh địa chỉ email của bạn bằng liên kết bên dưới (có hiệu lực trong 24 giờ).",
		Action: "Xác minh email",
		Outro:  "Nếu bạn không đăng ký tài khoản này, hãy bỏ qua email này.",
	})
}

// ResetPassword builds the password-reset message. To is left for the caller.
func ResetPassword(displayName, link string) Message {
	return render("Đặt lại mật khẩu Monarch", content{
		Name:   displayName,
		Link:   link,
		Intro:  "Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản của bạn. Dùng liên kết bên dưới để đặt mật khẩu mới (có hiệu lực trong 1 giờ).",
		Action: "Đặt lại mật khẩu",
		Outro:  "Nếu bạn không yêu cầu, hãy bỏ qua email này; mật khẩu của bạn không thay đổi.",
	})
}
