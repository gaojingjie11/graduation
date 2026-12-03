package thesis

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	data "ruitong-new-service/service/thesis"
)

type testAvatarStore struct {
	testVault
	byUser map[string][]byte
}

func (s *testAvatarStore) ReadAvatar(_ context.Context, user data.User) ([]byte, error) {
	return s.byUser[user.Username], nil
}

func (s *testAvatarStore) PutAvatar(_ context.Context, user data.User, contents []byte) ([]byte, error) {
	s.byUser[user.Username] = contents
	return contents, nil
}

func TestAvatarRoutesRequirePersonalSession(t *testing.T) {
	accounts := testAccounts{
		"operator": {Username: "operator"},
		"viewer":   {Username: "viewer"},
	}
	store := &testAvatarStore{byUser: map[string][]byte{}}
	sessionKey := bytes.Repeat([]byte("s"), 32)
	engine, err := newEngine(accounts, bytes.Repeat([]byte("d"), 32), sessionKey, store)
	if err != nil {
		t.Fatal(err)
	}
	signer := &api{key: sessionKey}
	operator, err := signer.signToken("operator", 0)
	if err != nil {
		t.Fatal(err)
	}
	viewer, err := signer.signToken("viewer", 0)
	if err != nil {
		t.Fatal(err)
	}
	call := func(method, token string, image io.Reader) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, "/api/thesis/profile/avatar?username=viewer", image)
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		res := httptest.NewRecorder()
		engine.ServeHTTP(res, req)
		return res
	}
	if got := call(http.MethodPut, "", bytes.NewBufferString("avatar")).Code; got != http.StatusUnauthorized {
		t.Fatalf("anonymous upload status = %d", got)
	}
	tooLarge := bytes.NewReader(make([]byte, data.MaxAvatarUploadBytes+1))
	if got := call(http.MethodPut, operator, tooLarge).Code; got != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversize upload status = %d", got)
	}
	if got := call(http.MethodPut, operator, bytes.NewBufferString("avatar")).Code; got != http.StatusOK {
		t.Fatalf("owner upload status = %d", got)
	}
	if got := call(http.MethodGet, operator, nil); got.Code != http.StatusOK || got.Body.String() != "avatar" {
		t.Fatalf("owner read status = %d, body = %q", got.Code, got.Body.String())
	}
	if got := call(http.MethodGet, viewer, nil).Code; got != http.StatusNoContent {
		t.Fatalf("different account's avatar status = %d", got)
	}
}
