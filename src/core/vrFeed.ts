import type { AxiosInstance } from 'axios';
import { IMAGE_HOSTS } from './hosts';
import type { PageData, PostData } from './scraper';

const DEFAULT_VR_FEED_URL = 'https://viper.click/vr.php';
const DEFAULT_LIMIT = 500;

export function getEnv(name: string): string | undefined {
  const proc = (
    globalThis as unknown as {
      process?: { env?: Record<string, string | undefined> };
    }
  ).process;
  return proc?.env?.[name];
}

export interface ViperUrlIds {
  threadId?: string;
  postId?: string;
}

interface VrPager {
  more?: number | boolean;
  next_after?: string | number;
}

interface VrFeedResponse {
  posts?: unknown[];
  data?: { posts?: unknown[] };
  pager?: VrPager;
}

/**
 * Extracts ViperGirls thread and/or post IDs from a forum URL.
 */
export function parseViperUrl(rawUrl: string): ViperUrlIds {
  const threadMatch =
    rawUrl.match(/\/threads\/(\d+)/i) || rawUrl.match(/[?&]t=(\d+)/i);
  const postMatch =
    rawUrl.match(/\/posts\/(\d+)/i) ||
    rawUrl.match(/#post(\d+)/i) ||
    rawUrl.match(/[?&]p=(\d+)/i);

  return {
    threadId: threadMatch?.[1],
    postId: postMatch?.[1],
  };
}

function extractImageLinks(rawPost: Record<string, unknown>): string[] {
  const candidates =
    (Array.isArray(rawPost.images) && rawPost.images) ||
    (Array.isArray(rawPost.links) && rawPost.links) ||
    [];

  const links: string[] = [];
  for (const item of candidates) {
    const url =
      typeof item === 'string'
        ? item
        : item && typeof item === 'object'
          ? String(
              (item as Record<string, unknown>).url ??
                (item as Record<string, unknown>).link ??
                (item as Record<string, unknown>).src ??
                '',
            )
          : '';
    if (url && IMAGE_HOSTS.some((h) => url.includes(h))) {
      links.push(url);
    }
  }
  return links;
}

function normalizeVrPost(raw: unknown): PostData | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const links = extractImageLinks(obj);
  if (!links.length) return null;

  const rawTitle = obj.title ?? obj.subject ?? obj.post_title ?? null;
  const rawId = obj.post_id ?? obj.postId ?? obj.id;

  return {
    title: typeof rawTitle === 'string' && rawTitle.trim() ? rawTitle.trim() : null,
    links,
    count: links.length,
    postId: rawId !== undefined && rawId !== null ? String(rawId) : undefined,
  };
}

/**
 * Fetches thread or post metadata via the ViperGirls Feed API v2 (`vr.php`).
 *
 * NOTE: The exact JSON payload keys (`posts`, `images`, `url`/`link`, `title`,
 * `post_id`) should be verified against a live `vr.php` response before
 * enabling `USE_VR_FEED=1` in production.
 */
export async function fetchThreadViaVrFeed(
  threadUrl: string,
  session: AxiosInstance,
  options: {
    feedUrl?: string;
    titleFilter?: string | null;
    since?: string;
  } = {},
): Promise<[PageData[], number] | null> {
  const { threadId, postId } = parseViperUrl(threadUrl);
  if (!threadId && !postId) return null;

  const feedUrl =
    options.feedUrl || getEnv('VRIPPER_FEED_URL') || DEFAULT_VR_FEED_URL;

  const allPosts: PostData[] = [];
  const seenLinks = new Set<string>();
  let nextAfter: string | number | undefined;
  let etag: string | undefined;
  let pageCount = 0;

  while (true) {
    const params: Record<string, string | number> = {
      limit: DEFAULT_LIMIT,
      dedupe: 1,
    };
    if (threadId) params.t = threadId;
    else if (postId) params.p = postId;
    if (options.since) params.since = options.since;
    if (nextAfter !== undefined) params.next_after = nextAfter;

    const headers: Record<string, string> = {
      'Accept-Encoding': 'gzip, deflate',
    };
    if (etag && nextAfter === undefined) {
      headers['If-None-Match'] = etag;
    }

    const res = await session.get<VrFeedResponse>(feedUrl, {
      params,
      headers,
      timeout: 30000,
      validateStatus: (s) => (s >= 200 && s < 300) || s === 304,
    });

    if (res.status === 304) break;
    if (typeof res.headers?.etag === 'string' && nextAfter === undefined) {
      etag = res.headers.etag;
    }

    const payload = res.data;
    if (!payload || typeof payload !== 'object') break;

    const rawPosts = Array.isArray(payload.posts)
      ? payload.posts
      : Array.isArray(payload.data?.posts)
        ? payload.data.posts
        : [];

    pageCount += 1;

    for (const raw of rawPosts) {
      const post = normalizeVrPost(raw);
      if (!post) continue;

      if (
        options.titleFilter &&
        (!post.title ||
          !post.title.toLowerCase().includes(options.titleFilter.toLowerCase()))
      ) {
        continue;
      }

      const uniqueLinks = post.links.filter((link) => {
        if (seenLinks.has(link)) return false;
        seenLinks.add(link);
        return true;
      });
      if (!uniqueLinks.length) continue;

      allPosts.push({
        ...post,
        links: uniqueLinks,
        count: uniqueLinks.length,
      });
    }

    const pager = payload.pager;
    const hasMore =
      pager &&
      pager.more !== 0 &&
      pager.more !== false &&
      pager.next_after !== undefined;
    if (!hasMore) break;
    nextAfter = pager.next_after;
  }

  if (!allPosts.length) return null;
  return [[{ page_num: 1, posts: allPosts }], Math.max(1, pageCount)];
}
