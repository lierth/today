import { describe, expect, it } from 'vitest';
import {
  resolveSubscriptionIcon,
  SUBSCRIPTION_ICON_MAP,
  SUBSCRIPTION_ICONS,
} from './subscriptionIcons';
import { SUB_PRESETS } from './subscriptions';

describe('subscriptionIcons registry', () => {
  it('contains 36 unique built-in icons (24 brand + 12 generic)', () => {
    expect(SUBSCRIPTION_ICONS).toHaveLength(36);
    expect(SUBSCRIPTION_ICON_MAP.size).toBe(36);
    expect(SUBSCRIPTION_ICONS.filter((i) => i.group === 'brand')).toHaveLength(24);
    expect(SUBSCRIPTION_ICONS.filter((i) => i.group === 'generic')).toHaveLength(12);
  });

  it('gives every SUB_PRESET a valid icon key in the registry', () => {
    for (const preset of SUB_PRESETS) {
      expect(preset.icon).toBeTruthy();
      expect(SUBSCRIPTION_ICON_MAP.has(preset.icon!)).toBe(true);
    }
  });
});

describe('resolveSubscriptionIcon priority chain', () => {
  it('prefers valid explicit icon over domain, name, and category', () => {
    const resolved = resolveSubscriptionIcon({
      icon: 'spotify',
      manage_url: 'https://claude.ai',
      name: 'ChatGPT Plus',
      category: 'ai',
    });
    expect(resolved.key).toBe('spotify');
  });

  it('matches manage_url hostname with www. stripping and subdomain suffixes', () => {
    expect(
      resolveSubscriptionIcon({
        manage_url: 'https://www.claude.ai/settings/billing',
        name: 'Custom Plan',
        category: 'other',
      }).key,
    ).toBe('claude');

    expect(
      resolveSubscriptionIcon({
        manage_url: 'https://billing.cloud.tencent.com/order',
        name: 'Server',
        category: 'other',
      }).key,
    ).toBe('tencent-cloud');

    expect(
      resolveSubscriptionIcon({
        manage_url: 'https://music.apple.com/cn/browse',
        name: 'Subscription',
        category: 'other',
      }).key,
    ).toBe('apple-music');

    // Must not falsely match suffix without dot boundary.
    expect(
      resolveSubscriptionIcon({
        manage_url: 'https://notchatgpt.com',
        name: 'Misc',
        category: 'other',
      }).key,
    ).toBe('credit-card');
  });

  it('matches name keywords with brand priority and short-word boundaries', () => {
    expect(resolveSubscriptionIcon({ name: 'Claude Pro', category: 'other' }).key).toBe('claude');
    expect(resolveSubscriptionIcon({ name: '哔哩哔哩大会员', category: 'other' }).key).toBe(
      'bilibili',
    );
    expect(resolveSubscriptionIcon({ name: '阿里云 ECS', category: 'other' }).key).toBe('aliyun');
    expect(resolveSubscriptionIcon({ name: '京东PLUS年卡', category: 'other' }).key).toBe(
      'jd-plus',
    );
    expect(resolveSubscriptionIcon({ name: 'QQ音乐绿钻', category: 'other' }).key).toBe('music');
    expect(resolveSubscriptionIcon({ name: '搬瓦工 VPS', category: 'other' }).key).toBe('server');
    expect(resolveSubscriptionIcon({ name: 'WPS大会员', category: 'other' }).key).toBe('wps');
    expect(resolveSubscriptionIcon({ name: '腾讯视频大会员', category: 'other' }).key).toBe('tv');
    expect(resolveSubscriptionIcon({ name: 'NetEase Mail', category: 'other' }).key).toBe(
      'credit-card',
    );
    expect(resolveSubscriptionIcon({ name: 'NetEase Cloud Music', category: 'other' }).key).toBe(
      'netease-music',
    );
    expect(resolveSubscriptionIcon({ icon: ' ChatGPT ', category: 'other' }).key).toBe('chatgpt');

    // Short English tokens must respect word boundaries.
    expect(resolveSubscriptionIcon({ name: 'Gmail Storage', category: 'other' }).key).toBe('cloud');
    expect(resolveSubscriptionIcon({ name: 'Daily News', category: 'other' }).key).toBe(
      'credit-card',
    );
    expect(resolveSubscriptionIcon({ name: 'Activity Pass', category: 'other' }).key).toBe(
      'credit-card',
    );
  });

  it('falls back to category defaults when no explicit/domain/name match exists', () => {
    expect(resolveSubscriptionIcon({ name: 'Unknown 1', category: 'ai' }).key).toBe('sparkles');
    expect(resolveSubscriptionIcon({ name: 'Unknown 2', category: 'cloud' }).key).toBe('cloud');
    expect(resolveSubscriptionIcon({ name: 'Unknown 3', category: 'media' }).key).toBe('tv');
    expect(resolveSubscriptionIcon({ name: 'Unknown 4', category: 'tools' }).key).toBe('wrench');
    expect(resolveSubscriptionIcon({ name: 'Unknown 5', category: 'membership' }).key).toBe(
      'crown',
    );
    expect(resolveSubscriptionIcon({ name: 'Unknown 6', category: 'other' }).key).toBe(
      'credit-card',
    );
  });

  it('silently falls through when explicit icon key is unknown', () => {
    expect(
      resolveSubscriptionIcon({
        icon: 'legacy-unknown-key',
        manage_url: 'https://github.com/settings/billing',
        name: 'Team Seat',
        category: 'tools',
      }).key,
    ).toBe('github');

    expect(
      resolveSubscriptionIcon({
        icon: 'nonexistent',
        name: 'Mystery Plan',
        category: 'membership',
      }).key,
    ).toBe('crown');

    expect(
      resolveSubscriptionIcon({
        icon: 'nonexistent',
        name: 'Mystery Plan',
      }).key,
    ).toBe('credit-card');
  });
});
