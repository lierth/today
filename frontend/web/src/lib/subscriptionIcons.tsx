import type { ComponentType } from 'react';
import type { SubCategory } from '@today/shared';
import {
  BookOpen,
  Cloud,
  Code2,
  CreditCard,
  Crown,
  Gamepad2,
  Globe,
  Music,
  Server,
  Sparkles,
  Tv,
  Wrench,
} from 'lucide-react';
import { cn } from '@/lib/utils';

export type SubscriptionIconGroup = 'brand' | 'generic';

export interface SubscriptionIconProps {
  className?: string;
}

export interface SubscriptionIconDef {
  key: string;
  group: SubscriptionIconGroup;
  labelZh: string;
  labelEn: string;
  keywords: string[];
  Component: ComponentType<SubscriptionIconProps>;
}

export interface SubscriptionIconInput {
  icon?: string | null;
  name?: string | null;
  manage_url?: string | null;
  category?: SubCategory | string | null;
}

function makeBrandIcon(render: () => React.ReactNode): ComponentType<SubscriptionIconProps> {
  return function BrandIcon({ className }: SubscriptionIconProps) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="currentColor"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        focusable="false"
        className={cn('shrink-0', className)}
      >
        {render()}
      </svg>
    );
  };
}

function makeLucideIcon(
  Icon: ComponentType<{ className?: string; strokeWidth?: number; 'aria-hidden'?: boolean }>,
): ComponentType<SubscriptionIconProps> {
  return function GenericIcon({ className }: SubscriptionIconProps) {
    return <Icon aria-hidden={true} strokeWidth={1.75} className={cn('shrink-0', className)} />;
  };
}

// 24 built-in monochrome solid brand silhouettes (Simple Icons style, balanced ~18x18 inside viewBox 0 0 24 24).
const CHATGPT_PETAL_ANGLES = [0, 60, 120, 180, 240, 300] as const;

const ChatGptIcon = makeBrandIcon(() => (
  <g>
    {CHATGPT_PETAL_ANGLES.map((deg) => (
      <path
        key={deg}
        d="M10.1 9.6V5.5A2.75 2.75 0 0 1 14.3 3.2l2.15 1.25-.9 1.56-2.15-1.25a.95.95 0 0 0-1.45.8V9.6Z"
        transform={`rotate(${deg} 12 12)`}
      />
    ))}
  </g>
));

const CLAUDE_RAY_SPECS: readonly [number, number][] = [
  [0, 8.8],
  [30, 7.2],
  [60, 8.6],
  [90, 7.4],
  [120, 8.8],
  [150, 7.2],
  [180, 8.6],
  [210, 7.4],
  [240, 8.8],
  [270, 7.2],
  [300, 8.6],
  [330, 7.4],
];

const ClaudeIcon = makeBrandIcon(() => (
  <g>
    <circle cx="12" cy="12" r="2.7" />
    {CLAUDE_RAY_SPECS.map(([deg, len]) => (
      <rect
        key={deg}
        x="11.05"
        y={12 - len}
        width="1.9"
        height={len - 1.2}
        rx="0.95"
        transform={`rotate(${deg} 12 12)`}
      />
    ))}
  </g>
));

const GeminiIcon = makeBrandIcon(() => (
  <path d="M12 2.8C12.75 7.9 16.1 11.25 21.2 12C16.1 12.75 12.75 16.1 12 21.2C11.25 16.1 7.9 12.75 2.8 12C7.9 11.25 11.25 7.9 12 2.8Z" />
));

const CursorIcon = makeBrandIcon(() => (
  <path
    fillRule="evenodd"
    d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9L12 3Zm0 2.05L6.1 8.45 12 11.85l5.9-3.4L12 5.05ZM5.9 10.1v5.45l5.15 2.95v-5.45L5.9 10.1Z"
  />
));

const GrokIcon = makeBrandIcon(() => (
  <g>
    <path d="M17.2 8.2a6.9 6.9 0 1 0 .6 7.4l-2.35-1.35a4.2 4.2 0 1 1-.38-4.5Z" />
    <rect x="10.7" y="2.4" width="2.6" height="19.2" rx="1.3" transform="rotate(45 12 12)" />
  </g>
));

const ICloudIcon = makeBrandIcon(() => (
  <path d="M7.1 18h10.4a3.6 3.6 0 0 0 .55-7.15A5.2 5.2 0 0 0 7.95 9.1 4.1 4.1 0 0 0 7.1 18Z" />
));

const AliyunIcon = makeBrandIcon(() => (
  <g>
    <path d="M8.6 6.2H5.2A2.2 2.2 0 0 0 3 8.4v7.2a2.2 2.2 0 0 0 2.2 2.2h3.4v-2.6H5.8V8.8h2.8V6.2Z" />
    <path d="M15.4 6.2h3.4A2.2 2.2 0 0 1 21 8.4v7.2a2.2 2.2 0 0 1-2.2 2.2h-3.4v-2.6h2.8V8.8h-2.8V6.2Z" />
    <rect x="8.8" y="10.7" width="6.4" height="2.6" rx="1.1" />
  </g>
));

const TencentCloudIcon = makeBrandIcon(() => (
  <path
    fillRule="evenodd"
    d="M7 18h10.5a3.55 3.55 0 0 0 .55-7.05A5.15 5.15 0 0 0 7.9 9.1 4.05 4.05 0 0 0 7 18Zm2.25-3.2a.85.85 0 0 1-.4-.8c.25-1.75 1.75-3.05 3.55-3.05 1.15 0 2.2.55 2.85 1.45a.85.85 0 0 1-1.38 1 1.85 1.85 0 0 0-1.47-.75c-.92 0-1.7.65-1.85 1.55a.85.85 0 0 1-1.3.6Z"
  />
));

const CloudflareIcon = makeBrandIcon(() => (
  <path d="M3 17.2h14.6a3.1 3.1 0 0 0 .6-6.14A4.65 4.65 0 0 0 9.15 9.1 3.6 3.6 0 0 0 3 13.7v3.5Zm15.45-5.7a2.8 2.8 0 0 1 2.95 2.75c0 1.4-.95 2.6-2.3 2.95h-1.6a3.7 3.7 0 0 0 .95-5.7Z" />
));

const GoogleOneIcon = makeBrandIcon(() => (
  <path d="M11.15 3.4h4.1v17.2h-4.1V9.05l-2.1 1.8a1.95 1.95 0 0 1-2.55-2.95l4.65-4.5Z" />
));

const BaiduNetdiskIcon = makeBrandIcon(() => (
  <path
    fillRule="evenodd"
    d="M7.1 18.2h10.4a3.6 3.6 0 0 0 .55-7.15A5.2 5.2 0 0 0 7.95 9.3 4.1 4.1 0 0 0 7.1 18.2Zm2.3-2.6a2 2 0 1 1 0-4 2 2 0 0 1 0 4Zm5.2 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4Z"
  />
));

const AppleMusicIcon = makeBrandIcon(() => (
  <g>
    <path d="M9 5.8L18.6 3.5v3.1L9 8.9Z" />
    <rect x="9" y="5.8" width="2.1" height="11.2" />
    <rect x="16.5" y="3.5" width="2.1" height="11.2" />
    <ellipse cx="8.15" cy="17.1" rx="2.95" ry="2.2" transform="rotate(-14 8.15 17.1)" />
    <ellipse cx="15.65" cy="15.1" rx="2.95" ry="2.2" transform="rotate(-14 15.65 15.1)" />
  </g>
));

const SpotifyIcon = makeBrandIcon(() => (
  <path
    fillRule="evenodd"
    d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM6.85 9.05c3.35-.95 7.25-.75 10.25.85a.85.85 0 0 1-.8 1.5c-2.65-1.4-6.1-1.55-9-.7a.85.85 0 0 1-.45-1.65Zm.7 3.2c2.75-.8 5.9-.65 8.45.75a.75.75 0 0 1-.7 1.32c-2.25-1.2-5.05-1.35-7.4-.65a.75.75 0 0 1-.35-1.42Zm.75 2.95c2.2-.6 4.7-.45 6.75.65a.65.65 0 0 1-.62 1.14c-1.78-.95-3.95-1.08-5.82-.55a.65.65 0 0 1-.31-1.24Z"
  />
));

const YoutubeIcon = makeBrandIcon(() => (
  <path
    fillRule="evenodd"
    d="M6.8 5.5h10.4A3.8 3.8 0 0 1 21 9.3v5.4a3.8 3.8 0 0 1-3.8 3.8H6.8A3.8 3.8 0 0 1 3 14.7V9.3a3.8 3.8 0 0 1 3.8-3.8ZM10.1 9.15v5.7L15.3 12l-5.2-2.85Z"
  />
));

const NetflixIcon = makeBrandIcon(() => (
  <g>
    <rect x="5.8" y="3" width="3.5" height="18" rx="0.5" />
    <rect x="14.7" y="3" width="3.5" height="18" rx="0.5" />
    <path d="M5.8 3h3.65l8.75 18h-3.65L5.8 3Z" />
  </g>
));

const BilibiliIcon = makeBrandIcon(() => (
  <g>
    <path
      fillRule="evenodd"
      d="M8.6 3.5a1 1 0 0 1 1.4.12L12 6.08l2-2.46a1 1 0 1 1 1.54 1.26l-1.94 2.4h4.2A3.2 3.2 0 0 1 21 10.48v6.22a3.2 3.2 0 0 1-3.2 3.2H6.2A3.2 3.2 0 0 1 3 16.7v-6.22a3.2 3.2 0 0 1 3.2-3.2h4.2L8.46 4.88A1 1 0 0 1 8.6 3.5ZM6.2 9.5a1 1 0 0 0-1 1v6.2a1 1 0 0 0 1 1h11.6a1 1 0 0 0 1-1v-6.2a1 1 0 0 0-1-1H6.2Z"
    />
    <rect x="7.4" y="12.2" width="3.1" height="1.8" rx="0.9" transform="rotate(24 8.95 13.1)" />
    <rect x="13.5" y="12.2" width="3.1" height="1.8" rx="0.9" transform="rotate(-24 15.05 13.1)" />
  </g>
));

const NeteaseMusicIcon = makeBrandIcon(() => (
  <path
    fillRule="evenodd"
    d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm2.4 3.45a1.05 1.05 0 0 1 1.25.8c.18.88.14 1.85.08 2.85a4.6 4.6 0 0 1 1.67 3.55c0 2.55-2.08 4.6-4.7 4.6s-4.75-1.92-4.75-4.35a4.2 4.2 0 0 1 2.75-3.95l.25-1.15a5.5 5.5 0 0 0-4.05 5.3c0 3.1 2.58 5.6 5.8 5.6a5.8 5.8 0 0 0 5.75-5.85 5.6 5.6 0 0 0-2.65-4.78l.1-1.35a1.05 1.05 0 0 1-1.5-1.27ZM12.8 11.4a2.35 2.35 0 0 0-2.5 2.35c0 1.22.92 2.15 2.15 2.15 1.32 0 2.35-.98 2.35-2.22a2.4 2.4 0 0 0-2-2.28Z"
  />
));

const GithubIcon = makeBrandIcon(() => (
  <path d="M12 2.8a9.2 9.2 0 0 0-2.9 17.93c.46.08.63-.2.63-.44v-1.7c-2.56.56-3.1-1.08-3.1-1.08-.42-1.06-1.02-1.34-1.02-1.34-.84-.57.06-.56.06-.56.92.06 1.4.95 1.4.95.82 1.4 2.16 1 2.68.76.08-.6.32-1 .58-1.23-2.04-.23-4.18-1.02-4.18-4.53 0-1 .36-1.82.95-2.46-.1-.23-.41-1.17.09-2.43 0 0 .77-.25 2.53.94a8.8 8.8 0 0 1 4.6 0c1.76-1.19 2.53-.94 2.53-.94.5 1.26.19 2.2.09 2.43.59.64.95 1.46.95 2.46 0 3.52-2.15 4.3-4.2 4.52.33.29.62.85.62 1.72v2.55c0 .25.17.53.64.44A9.2 9.2 0 0 0 12 2.8Z" />
));

const NotionIcon = makeBrandIcon(() => (
  <path
    fillRule="evenodd"
    d="M6.2 3.5h11.6a2.7 2.7 0 0 1 2.7 2.7v11.6a2.7 2.7 0 0 1-2.7 2.7H6.2a2.7 2.7 0 0 1-2.7-2.7V6.2a2.7 2.7 0 0 1 2.7-2.7Zm1.1 3.7v1.45h1.05v6.7H7.3v1.45h3.95v-1.45H10.1v-4.25l3.7 5.7h2.1V8.65h1.05V7.2h-3.8v1.45h1v4.2l-3.65-5.65H7.3Z"
  />
));

const OnePasswordIcon = makeBrandIcon(() => (
  <path
    fillRule="evenodd"
    d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 2.7a6.3 6.3 0 1 0 0 12.6 6.3 6.3 0 0 0 0-12.6Zm0 1.85a4.45 4.45 0 1 0 0 8.9 4.45 4.45 0 0 0 0-8.9Zm-1.25 1.85a1.25 1.25 0 1 1 2.5 0v5.2a1.25 1.25 0 1 1-2.5 0V9.4Z"
  />
));

const WpsIcon = makeBrandIcon(() => (
  <path d="M3 6.2h3.15l2.1 7.6 2.65-4.35a1.25 1.25 0 0 1 2.2 0l2.65 4.35 2.1-7.6H21l-3.5 11.1a1.5 1.5 0 0 1-2.73.32L12 12.8l-2.77 4.82a1.5 1.5 0 0 1-2.73-.32L3 6.2Z" />
));

const Vip88Icon = makeBrandIcon(() => (
  <path
    fillRule="evenodd"
    d="M6.4 5h11.2A3.4 3.4 0 0 1 21 8.4v7.2a3.4 3.4 0 0 1-3.4 3.4H6.4A3.4 3.4 0 0 1 3 15.6V8.4A3.4 3.4 0 0 1 6.4 5Zm2.25 6.35a1.55 1.55 0 1 0 0-3.1 1.55 1.55 0 0 0 0 3.1Zm0 4.4a1.85 1.85 0 1 0 0-3.7 1.85 1.85 0 0 0 0 3.7Zm6.7-4.4a1.55 1.55 0 1 0 0-3.1 1.55 1.55 0 0 0 0 3.1Zm0 4.4a1.85 1.85 0 1 0 0-3.7 1.85 1.85 0 0 0 0 3.7Z"
  />
));

const JdPlusIcon = makeBrandIcon(() => (
  <path
    fillRule="evenodd"
    d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9L12 3Zm-1.2 4.8v3h-3v2.4h3v3h2.4v-3h3v-2.4h-3v-3h-2.4Z"
  />
));

const AmazonPrimeIcon = makeBrandIcon(() => (
  <g>
    <path
      fillRule="evenodd"
      d="M12.35 4.2c2.55 0 4.1 1.28 4.1 3.58v4.6a1.1 1.1 0 0 1-2.16.3l-.16-.58c-.68.76-1.66 1.18-2.83 1.18-1.92 0-3.35-1.12-3.35-2.75 0-1.78 1.5-2.82 3.92-2.92l2.14-.08v-.18c0-1.02-.64-1.58-1.82-1.58-.86 0-1.52.28-2.12.7a.85.85 0 0 1-1-1.38c.82-.62 1.98-.99 3.28-.99Zm1.66 4.92-1.78.08c-1.22.06-1.88.5-1.88 1.28 0 .74.6 1.2 1.48 1.2 1.24 0 2.18-.82 2.18-2.06v-.5Z"
    />
    <path d="M4.2 14.3c4.25 3.62 10.65 3.88 14.95.62a.9.9 0 1 1 1.08 1.44c-4.92 3.7-12.18 3.42-17.02-.7a.9.9 0 1 1 .99-1.36Z" />
    <path d="M17.3 13.75l3.95-.42a.6.6 0 0 1 .65.72l-.82 3.88a.62.62 0 0 1-1.18.08l-.48-1.56-1.6-.68a.62.62 0 0 1-.52-.62.6.6 0 0 1 .55-.6l-.55-.8Z" />
  </g>
));

export const SUBSCRIPTION_ICONS: readonly SubscriptionIconDef[] = [
  // AI (5)
  {
    key: 'chatgpt',
    group: 'brand',
    labelZh: 'ChatGPT',
    labelEn: 'ChatGPT',
    keywords: ['chatgpt', 'openai', 'gpt', 'plus'],
    Component: ChatGptIcon,
  },
  {
    key: 'claude',
    group: 'brand',
    labelZh: 'Claude',
    labelEn: 'Claude',
    keywords: ['claude', 'anthropic', 'pro'],
    Component: ClaudeIcon,
  },
  {
    key: 'gemini',
    group: 'brand',
    labelZh: 'Gemini',
    labelEn: 'Gemini',
    keywords: ['gemini', 'google ai'],
    Component: GeminiIcon,
  },
  {
    key: 'cursor',
    group: 'brand',
    labelZh: 'Cursor',
    labelEn: 'Cursor',
    keywords: ['cursor', 'ide', 'ai'],
    Component: CursorIcon,
  },
  {
    key: 'grok',
    group: 'brand',
    labelZh: 'Grok',
    labelEn: 'Grok',
    keywords: ['grok', 'xai', 'supergrok'],
    Component: GrokIcon,
  },
  // Cloud (6)
  {
    key: 'icloud',
    group: 'brand',
    labelZh: 'iCloud',
    labelEn: 'iCloud',
    keywords: ['icloud', 'apple', 'cloud', '云'],
    Component: ICloudIcon,
  },
  {
    key: 'aliyun',
    group: 'brand',
    labelZh: '阿里云',
    labelEn: 'Aliyun',
    keywords: ['aliyun', 'alibaba', '阿里云', '云'],
    Component: AliyunIcon,
  },
  {
    key: 'tencent-cloud',
    group: 'brand',
    labelZh: '腾讯云',
    labelEn: 'Tencent Cloud',
    keywords: ['tencent', 'qcloud', '腾讯云', '云'],
    Component: TencentCloudIcon,
  },
  {
    key: 'cloudflare',
    group: 'brand',
    labelZh: 'Cloudflare',
    labelEn: 'Cloudflare',
    keywords: ['cloudflare', 'cdn', 'dns'],
    Component: CloudflareIcon,
  },
  {
    key: 'google-one',
    group: 'brand',
    labelZh: 'Google One',
    labelEn: 'Google One',
    keywords: ['google one', 'googleone', 'drive'],
    Component: GoogleOneIcon,
  },
  {
    key: 'baidu-netdisk',
    group: 'brand',
    labelZh: '百度网盘',
    labelEn: 'Baidu Netdisk',
    keywords: ['baidu', 'netdisk', '百度网盘', '网盘'],
    Component: BaiduNetdiskIcon,
  },
  // Media (6)
  {
    key: 'apple-music',
    group: 'brand',
    labelZh: 'Apple Music',
    labelEn: 'Apple Music',
    keywords: ['apple music', 'music', '音乐'],
    Component: AppleMusicIcon,
  },
  {
    key: 'spotify',
    group: 'brand',
    labelZh: 'Spotify',
    labelEn: 'Spotify',
    keywords: ['spotify', 'music', '音乐'],
    Component: SpotifyIcon,
  },
  {
    key: 'youtube',
    group: 'brand',
    labelZh: 'YouTube',
    labelEn: 'YouTube',
    keywords: ['youtube', 'yt', 'video', '视频'],
    Component: YoutubeIcon,
  },
  {
    key: 'netflix',
    group: 'brand',
    labelZh: 'Netflix',
    labelEn: 'Netflix',
    keywords: ['netflix', '奈飞', '网飞', 'video'],
    Component: NetflixIcon,
  },
  {
    key: 'bilibili',
    group: 'brand',
    labelZh: '哔哩哔哩',
    labelEn: 'Bilibili',
    keywords: ['bilibili', 'b站', '哔哩哔哩', '大会员'],
    Component: BilibiliIcon,
  },
  {
    key: 'netease-music',
    group: 'brand',
    labelZh: '网易云音乐',
    labelEn: 'NetEase Music',
    keywords: ['netease', '网易云', '音乐'],
    Component: NeteaseMusicIcon,
  },
  // Tools (4)
  {
    key: 'github',
    group: 'brand',
    labelZh: 'GitHub',
    labelEn: 'GitHub',
    keywords: ['github', 'git', 'copilot'],
    Component: GithubIcon,
  },
  {
    key: 'notion',
    group: 'brand',
    labelZh: 'Notion',
    labelEn: 'Notion',
    keywords: ['notion', '笔记', 'notes'],
    Component: NotionIcon,
  },
  {
    key: '1password',
    group: 'brand',
    labelZh: '1Password',
    labelEn: '1Password',
    keywords: ['1password', 'password', '密码'],
    Component: OnePasswordIcon,
  },
  {
    key: 'wps',
    group: 'brand',
    labelZh: 'WPS',
    labelEn: 'WPS',
    keywords: ['wps', '金山文档', '稻壳', 'office'],
    Component: WpsIcon,
  },
  // Membership (3)
  {
    key: '88vip',
    group: 'brand',
    labelZh: '88VIP',
    labelEn: '88VIP',
    keywords: ['88vip', '88会员', '淘宝', '天猫'],
    Component: Vip88Icon,
  },
  {
    key: 'jd-plus',
    group: 'brand',
    labelZh: '京东 PLUS',
    labelEn: 'JD PLUS',
    keywords: ['jd plus', '京东plus', '京东会员', 'jd'],
    Component: JdPlusIcon,
  },
  {
    key: 'amazon-prime',
    group: 'brand',
    labelZh: 'Amazon Prime',
    labelEn: 'Amazon Prime',
    keywords: ['amazon', 'prime', 'prime video'],
    Component: AmazonPrimeIcon,
  },
  // Generic (12)
  {
    key: 'sparkles',
    group: 'generic',
    labelZh: 'AI 智能',
    labelEn: 'AI',
    keywords: ['ai', 'sparkles', '智能', '大模型', 'llm'],
    Component: makeLucideIcon(Sparkles),
  },
  {
    key: 'cloud',
    group: 'generic',
    labelZh: '云服务',
    labelEn: 'Cloud',
    keywords: ['cloud', '云', '网盘', '存储', '备份'],
    Component: makeLucideIcon(Cloud),
  },
  {
    key: 'tv',
    group: 'generic',
    labelZh: '影音',
    labelEn: 'Media',
    keywords: ['tv', 'media', '影音', '视频', '影视'],
    Component: makeLucideIcon(Tv),
  },
  {
    key: 'wrench',
    group: 'generic',
    labelZh: '工具',
    labelEn: 'Tools',
    keywords: ['wrench', 'tools', '工具', '效率'],
    Component: makeLucideIcon(Wrench),
  },
  {
    key: 'crown',
    group: 'generic',
    labelZh: '会员',
    labelEn: 'Membership',
    keywords: ['crown', 'vip', 'member', '会员'],
    Component: makeLucideIcon(Crown),
  },
  {
    key: 'credit-card',
    group: 'generic',
    labelZh: '订阅账单',
    labelEn: 'Billing',
    keywords: ['credit', 'card', 'bill', '订阅', '账单', '其他'],
    Component: makeLucideIcon(CreditCard),
  },
  {
    key: 'music',
    group: 'generic',
    labelZh: '音乐',
    labelEn: 'Music',
    keywords: ['music', 'audio', '音乐', '音频', '播客'],
    Component: makeLucideIcon(Music),
  },
  {
    key: 'server',
    group: 'generic',
    labelZh: '服务器',
    labelEn: 'Server',
    keywords: ['server', 'vps', 'nas', '服务器', '主机'],
    Component: makeLucideIcon(Server),
  },
  {
    key: 'globe',
    group: 'generic',
    labelZh: '网络域名',
    labelEn: 'Network',
    keywords: ['globe', 'domain', 'dns', 'vpn', '域名', '网络'],
    Component: makeLucideIcon(Globe),
  },
  {
    key: 'code',
    group: 'generic',
    labelZh: '开发编程',
    labelEn: 'Code',
    keywords: ['code', 'dev', 'api', '开发', '编程'],
    Component: makeLucideIcon(Code2),
  },
  {
    key: 'book',
    group: 'generic',
    labelZh: '阅读学习',
    labelEn: 'Reading',
    keywords: ['book', 'read', '阅读', '读书', '学习'],
    Component: makeLucideIcon(BookOpen),
  },
  {
    key: 'gamepad',
    group: 'generic',
    labelZh: '游戏',
    labelEn: 'Gaming',
    keywords: ['game', 'gamepad', '游戏', 'steam', 'xbox', 'switch'],
    Component: makeLucideIcon(Gamepad2),
  },
];

export const SUBSCRIPTION_ICON_MAP = new Map<string, SubscriptionIconDef>(
  SUBSCRIPTION_ICONS.map((def) => [def.key, def]),
);

const DEFAULT_FALLBACK_ICON = SUBSCRIPTION_ICON_MAP.get('credit-card')!;

const CATEGORY_DEFAULT_ICON_KEY: Record<SubCategory, string> = {
  ai: 'sparkles',
  cloud: 'cloud',
  media: 'tv',
  tools: 'wrench',
  membership: 'crown',
  other: 'credit-card',
};

const DOMAIN_ICON_RULES: readonly [domain: string, key: string][] = [
  // Longer / subdomain-specific entries first.
  ['gemini.google.com', 'gemini'],
  ['ai.google.dev', 'gemini'],
  ['one.google.com', 'google-one'],
  ['cloud.tencent.com', 'tencent-cloud'],
  ['pan.baidu.com', 'baidu-netdisk'],
  ['yun.baidu.com', 'baidu-netdisk'],
  ['music.apple.com', 'apple-music'],
  ['music.163.com', 'netease-music'],
  ['88vip.tmall.com', '88vip'],
  ['plus.jd.com', 'jd-plus'],
  ['chatgpt.com', 'chatgpt'],
  ['openai.com', 'chatgpt'],
  ['claude.ai', 'claude'],
  ['anthropic.com', 'claude'],
  ['cursor.com', 'cursor'],
  ['cursor.sh', 'cursor'],
  ['grok.com', 'grok'],
  ['x.ai', 'grok'],
  ['icloud.com.cn', 'icloud'],
  ['icloud.com', 'icloud'],
  ['aliyun.com', 'aliyun'],
  ['alibabacloud.com', 'aliyun'],
  ['qcloud.com', 'tencent-cloud'],
  ['cloudflare.com', 'cloudflare'],
  ['spotify.com', 'spotify'],
  ['youtube.com', 'youtube'],
  ['youtu.be', 'youtube'],
  ['netflix.com', 'netflix'],
  ['bilibili.com', 'bilibili'],
  ['b23.tv', 'bilibili'],
  ['github.com', 'github'],
  ['notion.so', 'notion'],
  ['notion.site', 'notion'],
  ['1password.com', '1password'],
  ['wps.cn', 'wps'],
  ['wps.com', 'wps'],
  ['kdocs.cn', 'wps'],
  ['primevideo.com', 'amazon-prime'],
];

const BRAND_NAME_RULES: readonly [pattern: RegExp, key: string][] = [
  [/chatgpt|openai|gpt-?\d|\bgpt\b/i, 'chatgpt'],
  [/claude|anthropic/i, 'claude'],
  [/gemini/i, 'gemini'],
  [/\bcursor\b/i, 'cursor'],
  [/supergrok|\bgrok\b/i, 'grok'],
  [/icloud/i, 'icloud'],
  [/阿里云|aliyun|alibaba\s*cloud|万网/i, 'aliyun'],
  [/腾讯云|tencent\s*cloud|qcloud/i, 'tencent-cloud'],
  [/cloudflare/i, 'cloudflare'],
  [/google\s*one|googleone/i, 'google-one'],
  [/百度网盘|百度云|baidu\s*netdisk|baiduyun/i, 'baidu-netdisk'],
  [/apple\s*music/i, 'apple-music'],
  [/spotify/i, 'spotify'],
  [/youtube|\byt\b/i, 'youtube'],
  [/netflix|奈飞|网飞/i, 'netflix'],
  [/bilibili|b站|哔哩哔哩/i, 'bilibili'],
  [/网易云|netease\s*(?:cloud\s*)?music/i, 'netease-music'],
  [/github/i, 'github'],
  [/\bnotion\b/i, 'notion'],
  [/1password/i, '1password'],
  [/\bwps\b|金山文档|稻壳/i, 'wps'],
  [/88\s*vip|88会员/i, '88vip'],
  [/jd\s*plus|京东\s*plus|京东会员/i, 'jd-plus'],
  [/amazon\s*prime|prime\s*video|\bprime\b/i, 'amazon-prime'],
];

const GENERIC_NAME_RULES: readonly [pattern: RegExp, key: string][] = [
  [/\bmusic\b|音乐|酷狗|酷我/i, 'music'],
  [/\bserver\b|服务器|\bvps\b|\bnas\b|\becs\b|主机/i, 'server'],
  [/\bdomain\b|域名|\bdns\b|\bcdn\b|\bvpn\b|代理|机场|\bproxy\b/i, 'globe'],
  [/\bide\b|\bapi\b|copilot|编程|代码|\bdev\b/i, 'code'],
  [/\bbook\b|kindle|读书|阅读|杂志|newsletter/i, 'book'],
  [/\bgame\b|\bsteam\b|xbox|playstation|\bpsn\b|\bswitch\b|nintendo|游戏/i, 'gamepad'],
  [/\bvideo\b|视频|爱奇艺|优酷|芒果|disney|\bhbo\b|影视|追剧|\btv\b/i, 'tv'],
  [/\bcloud\b|网盘|云盘|存储|备份|storage|drive|dropbox/i, 'cloud'],
  [/\bai\b|\bllm\b|大模型|智能/i, 'sparkles'],
  [/会员|\bvip\b|\bmember\b/i, 'crown'],
  [/\btool\b|工具|效率|笔记|密码/i, 'wrench'],
];

function extractHostname(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

function matchDomain(hostname: string): string | null {
  if (!hostname) return null;
  for (const [domain, key] of DOMAIN_ICON_RULES) {
    if (hostname === domain || hostname.endsWith(`.${domain}`)) {
      return key;
    }
  }
  return null;
}

function matchName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  for (const [pattern, key] of BRAND_NAME_RULES) {
    if (pattern.test(trimmed)) return key;
  }
  for (const [pattern, key] of GENERIC_NAME_RULES) {
    if (pattern.test(trimmed)) return key;
  }
  return null;
}

/**
 * Single source of truth for subscription icon resolution:
 * 1) Explicit valid icon key in registry
 * 2) Manage URL hostname (without www., exact or subdomain suffix)
 * 3) Name keyword matching (brand before generic, word boundaries on short English words)
 * 4) Category default icon
 * 5) Final fallback (`credit-card`)
 * Unknown explicit keys silently fall through to steps 2-4.
 */
export function resolveSubscriptionIcon(sub: SubscriptionIconInput): SubscriptionIconDef {
  const explicit = sub.icon?.trim().toLowerCase();
  if (explicit) {
    const found = SUBSCRIPTION_ICON_MAP.get(explicit);
    if (found) return found;
  }

  const domainKey = matchDomain(extractHostname(sub.manage_url));
  if (domainKey) {
    const found = SUBSCRIPTION_ICON_MAP.get(domainKey);
    if (found) return found;
  }

  if (sub.name) {
    const nameKey = matchName(sub.name);
    if (nameKey) {
      const found = SUBSCRIPTION_ICON_MAP.get(nameKey);
      if (found) return found;
    }
  }

  const catKey =
    sub.category && sub.category in CATEGORY_DEFAULT_ICON_KEY
      ? CATEGORY_DEFAULT_ICON_KEY[sub.category as SubCategory]
      : 'credit-card';
  return SUBSCRIPTION_ICON_MAP.get(catKey) ?? DEFAULT_FALLBACK_ICON;
}

export function getSubscriptionIconLabel(def: SubscriptionIconDef, locale: string): string {
  return locale.startsWith('en') ? def.labelEn : def.labelZh;
}

export function SubscriptionIcon({
  sub,
  className,
}: {
  sub: SubscriptionIconInput;
  className?: string;
}) {
  const { Component } = resolveSubscriptionIcon(sub);
  return <Component className={className} />;
}
