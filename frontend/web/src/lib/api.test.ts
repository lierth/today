import { describe, expect, it } from 'vitest';
import { ApiRequestError, formatUserError } from './api';

describe('formatUserError', () => {
  it('maps network and timeout failures to friendly Chinese', () => {
    expect(formatUserError(new TypeError('Failed to fetch'))).toBe(
      '网络连接失败，请检查网络后重试。',
    );
    expect(formatUserError(new DOMException('The operation was aborted.', 'AbortError'))).toBe(
      '请求超时，请稍后重试。',
    );
    expect(formatUserError(new ApiRequestError(0, 'fetch failed'))).toBe(
      '连接失败，请检查网络或确认 Today 正在运行后重试。',
    );
  });

  it('maps raw English HTTP errors while preserving Chinese messages', () => {
    expect(formatUserError(new ApiRequestError(404, 'Not Found'))).toBe(
      '请求的记录不存在或已被删除。',
    );
    expect(formatUserError(new ApiRequestError(500, 'Internal Server Error'))).toBe(
      '服务暂时遇到问题，请稍后重试。',
    );
    expect(formatUserError(new ApiRequestError(400, '密码至少 8 位'))).toBe('密码至少 8 位');
    expect(formatUserError(new Error('网络连接中断'))).toBe('网络连接中断');
  });
});
