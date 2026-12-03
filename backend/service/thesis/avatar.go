package thesis

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"image"
	"image/color"
	_ "image/gif"
	_ "image/jpeg"
	"image/png"
	"io"
	"time"

	"github.com/minio/minio-go/v7"
)

const (
	avatarBucket = "industrial-thesis-avatars"
	// MaxAvatarUploadBytes caps the original image before decoding.
	MaxAvatarUploadBytes = 5 << 20
	maxAvatarPixels      = 16_000_000
	maxAvatarSide        = 384
	maxStoredAvatarBytes = 768 << 10
)

// ErrInvalidAvatar indicates that the upload could not be accepted as an avatar.
var ErrInvalidAvatar = errors.New("invalid avatar image")

func avatarObjectKey(user User) string {
	identity := user.Username + "\x00" + user.CreatedAt.UTC().Format(time.RFC3339Nano)
	return fmt.Sprintf("%x.png", sha256.Sum256([]byte(identity)))
}

// ReadAvatar reads the current account's avatar from the private image bucket.
// A missing object or bucket indicates that the account uses the default avatar.
func (v *Vault) ReadAvatar(ctx context.Context, user User) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	object, err := v.objects.GetObject(ctx, avatarBucket, avatarObjectKey(user), minio.GetObjectOptions{})
	if err != nil {
		return nil, err
	}
	defer object.Close()
	data, err := io.ReadAll(io.LimitReader(object, maxStoredAvatarBytes+1))
	if err != nil {
		switch minio.ToErrorResponse(err).Code {
		case "NoSuchBucket", "NoSuchKey":
			return nil, nil
		}
		return nil, err
	}
	if len(data) > maxStoredAvatarBytes || !bytes.HasPrefix(data, []byte("\x89PNG\r\n\x1a\n")) {
		return nil, errors.New("invalid stored avatar")
	}
	return data, nil
}

// PutAvatar normalizes a raster image and atomically replaces the account's object.
func (v *Vault) PutAvatar(ctx context.Context, user User, upload []byte) ([]byte, error) {
	normalized, err := normalizeAvatar(upload)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	exists, err := v.objects.BucketExists(ctx, avatarBucket)
	if err != nil {
		return nil, err
	}
	if !exists {
		err := v.objects.MakeBucket(ctx, avatarBucket, minio.MakeBucketOptions{})
		if err != nil && minio.ToErrorResponse(err).Code != "BucketAlreadyOwnedByYou" {
			return nil, err
		}
	}
	_, err = v.objects.PutObject(ctx, avatarBucket, avatarObjectKey(user), bytes.NewReader(normalized),
		int64(len(normalized)), minio.PutObjectOptions{ContentType: "image/png", CacheControl: "private, no-store"})
	if err != nil {
		return nil, err
	}
	return normalized, nil
}

func normalizeAvatar(upload []byte) ([]byte, error) {
	if len(upload) == 0 || len(upload) > MaxAvatarUploadBytes {
		return nil, ErrInvalidAvatar
	}
	header, _, err := image.DecodeConfig(bytes.NewReader(upload))
	if err != nil || header.Width < 1 || header.Height < 1 || header.Width > maxAvatarPixels/header.Height {
		return nil, ErrInvalidAvatar
	}
	source, _, err := image.Decode(bytes.NewReader(upload))
	if err != nil || source.Bounds().Size() != image.Pt(header.Width, header.Height) {
		return nil, ErrInvalidAvatar
	}
	crop := min(header.Width, header.Height)
	side := min(crop, maxAvatarSide)
	left := source.Bounds().Min.X + (header.Width-crop)/2
	top := source.Bounds().Min.Y + (header.Height-crop)/2
	dst := image.NewNRGBA(image.Rect(0, 0, side, side))
	for y := 0; y < side; y++ {
		// Sample pixel centers from the same square used by the preview.
		sy := top + (2*y+1)*crop/(2*side)
		for x := 0; x < side; x++ {
			sx := left + (2*x+1)*crop/(2*side)
			dst.SetNRGBA(x, y, color.NRGBAModel.Convert(source.At(sx, sy)).(color.NRGBA))
		}
	}
	var normalized bytes.Buffer
	if err := png.Encode(&normalized, dst); err != nil {
		return nil, err
	}
	return normalized.Bytes(), nil
}
