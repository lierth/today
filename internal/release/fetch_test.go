package release

import (
	"context"
	"errors"
	"testing"
)

func TestExplainUpdateError(t *testing.T) {
	cases := []struct {
		err  error
		want string
	}{
		{nil, ""},
		{errors.New("proxyconnect tcp: dial tcp 127.0.0.1:7890: connect: connection refused"), "代理无法连接，请检查『网络 → 代理』设置或关闭代理"},
		{&HTTPError{StatusCode: 404}, "仓库暂未发布正式版本"},
		{errors.New("更新源返回 HTTP 404"), "仓库暂未发布正式版本"},
		{&HTTPError{StatusCode: 403}, "更新源请求频繁，请稍后再试"},
		{&HTTPError{StatusCode: 429}, "更新源请求频繁，请稍后再试"},
		{context.DeadlineExceeded, "连接更新源超时，请检查网络或代理"},
		{errors.New("dial tcp: lookup api.github.com: no such host"), "无法解析更新源地址，请检查网络"},
		{errors.New("unexpected EOF"), "检查更新失败，请稍后重试"},
	}
	for _, tc := range cases {
		if got := ExplainUpdateError(tc.err); got != tc.want {
			t.Errorf("ExplainUpdateError(%v) = %q, want %q", tc.err, got, tc.want)
		}
	}
}

func TestDetectDeployModeEnv(t *testing.T) {
	t.Setenv("TODAY_DOCKER", "1")
	if got := DetectDeployMode(); got != "docker" {
		t.Fatalf("DetectDeployMode() = %q, want docker", got)
	}
}
