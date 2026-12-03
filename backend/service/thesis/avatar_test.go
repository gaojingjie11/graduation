package thesis

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/color"
	"image/png"
	"os"
	"testing"
	"time"

	"github.com/minio/minio-go/v7"
)

func avatarPNG(t *testing.T) []byte {
	t.Helper()
	src := image.NewNRGBA(image.Rect(0, 0, 800, 400))
	src.SetNRGBA(200, 0, color.NRGBA{R: 220, A: 255})
	var input bytes.Buffer
	if err := png.Encode(&input, src); err != nil {
		t.Fatal(err)
	}
	return input.Bytes()
}

func TestNormalizeAvatar(t *testing.T) {
	data, err := normalizeAvatar(avatarPNG(t))
	if err != nil {
		t.Fatal(err)
	}
	img, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	if img.Bounds().Size() != image.Pt(384, 384) {
		t.Fatalf("normalized avatar bounds = %v", img.Bounds())
	}
	if _, err := normalizeAvatar([]byte("<svg/>")); !errors.Is(err, ErrInvalidAvatar) {
		t.Fatalf("non-raster upload error = %v", err)
	}
}

func TestAvatarMinIO(t *testing.T) {
	if os.Getenv("THESIS_TEST_AVATAR_MINIO") != "1" {
		t.Skip("set THESIS_TEST_AVATAR_MINIO=1 to run against local object storage")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	vault, err := OpenVault(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer vault.Close(ctx)

	user := User{Username: "avatar-verification", CreatedAt: time.Now()}
	key := avatarObjectKey(user)
	t.Cleanup(func() {
		cleanup, stop := context.WithTimeout(context.Background(), 5*time.Second)
		defer stop()
		if err := vault.objects.RemoveObject(cleanup, avatarBucket, key, minio.RemoveObjectOptions{}); err != nil {
			t.Error("clean up temporary avatar:", err)
		}
	})
	before, err := vault.ReadAvatar(ctx, user)
	if err != nil || len(before) > 0 {
		t.Fatalf("new identity has avatar = %t, error = %v", len(before) > 0, err)
	}
	saved, err := vault.PutAvatar(ctx, user, avatarPNG(t))
	if err != nil {
		t.Fatal(err)
	}
	stored, err := vault.ReadAvatar(ctx, user)
	if err != nil || !bytes.Equal(stored, saved) {
		t.Fatalf("stored PNG matches upload = %t, error = %v", bytes.Equal(stored, saved), err)
	}
	user.CreatedAt = user.CreatedAt.Add(time.Second)
	separate, err := vault.ReadAvatar(ctx, user)
	if err != nil || len(separate) > 0 {
		t.Fatalf("different identity has avatar = %t, error = %v", len(separate) > 0, err)
	}
}
