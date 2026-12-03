package thesis

import (
	"context"
	"errors"
	"io"
	"net/http"

	"github.com/gin-gonic/gin"

	"ruitong-new-service/service/thesis"
)

type avatarStore interface {
	ReadAvatar(context.Context, thesis.User) ([]byte, error)
	PutAvatar(context.Context, thesis.User, []byte) ([]byte, error)
}

func (a *api) profileAvatar(c *gin.Context) {
	store, exists := a.vault.(avatarStore)
	if !exists {
		fail(c, http.StatusServiceUnavailable, "头像存储暂时不可用")
		return
	}
	data, err := store.ReadAvatar(c.Request.Context(), currentAccount(c))
	if err != nil {
		fail(c, http.StatusServiceUnavailable, "暂时无法读取头像")
		return
	}
	if len(data) == 0 {
		c.Status(http.StatusNoContent)
		return
	}
	writeAvatar(c, data)
}

func (a *api) updateProfileAvatar(c *gin.Context) {
	store, exists := a.vault.(avatarStore)
	if !exists {
		fail(c, http.StatusServiceUnavailable, "头像存储暂时不可用")
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, thesis.MaxAvatarUploadBytes)
	upload, err := io.ReadAll(c.Request.Body)
	if err != nil {
		var limit *http.MaxBytesError
		if errors.As(err, &limit) {
			fail(c, http.StatusRequestEntityTooLarge, "请选择 5 MB 以内的图片")
		} else {
			fail(c, http.StatusBadRequest, "图片上传中断，请重试")
		}
		return
	}
	avatar, err := store.PutAvatar(c.Request.Context(), currentAccount(c), upload)
	switch {
	case errors.Is(err, thesis.ErrInvalidAvatar):
		fail(c, http.StatusBadRequest, "请选择有效的 JPG、PNG 或 GIF 图片，长宽乘积不超过 1600 万像素")
	case err != nil:
		fail(c, http.StatusServiceUnavailable, "头像保存失败，请稍后重试")
	default:
		writeAvatar(c, avatar)
	}
}

func writeAvatar(c *gin.Context, data []byte) {
	c.Header("X-Content-Type-Options", "nosniff")
	c.Data(http.StatusOK, "image/png", data)
}
