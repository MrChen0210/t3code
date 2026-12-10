// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off globalFetch:off - public market fetch only; no local filesystem access.
import type {
  SkillMarketItem,
  SkillMarketResult,
  SkillMarketTab,
  SkillMarketView,
} from "@t3tools/contracts";

const SEARCH_ENDPOINT = "https://skills.sh/api/search";
const PAGE_ENDPOINTS: Record<SkillMarketTab, string> = {
  all: "https://www.skills.sh/",
  trending: "https://www.skills.sh/trending",
  hot: "https://www.skills.sh/hot",
};
const CACHE_TTL_MS = 60_000;
const FETCH_TIMEOUT_MS = 15_000;

interface CacheEntry {
  readonly at: number;
  readonly value: SkillMarketView;
}

const cache = new Map<string, CacheEntry>();

function parseInitialSkills(html: string): ReadonlyArray<Record<string, unknown>> {
  const scripts = [...html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/gu)];
  for (const script of scripts) {
    let decoded: string;
    try {
      decoded = JSON.parse(`"${script[1]!}"`) as string;
    } catch {
      continue;
    }
    const marker = '"initialSkills":';
    const markerIndex = decoded.indexOf(marker);
    if (markerIndex < 0) continue;
    const start = decoded.indexOf("[", markerIndex + marker.length);
    if (start < 0) continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let index = start; index < decoded.length; index += 1) {
      const character = decoded[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (character === "\\") escaped = true;
        else if (character === '"') inString = false;
        continue;
      }
      if (character === '"') {
        inString = true;
        continue;
      }
      if (character === "[") depth += 1;
      else if (character === "]") {
        depth -= 1;
        if (depth === 0) {
          try {
            const value: unknown = JSON.parse(decoded.slice(start, index + 1));
            if (Array.isArray(value))
              return value.filter(
                (item): item is Record<string, unknown> =>
                  typeof item === "object" && item !== null,
              );
          } catch {
            break;
          }
        }
      }
    }
  }
  return [];
}

function toItem(raw: Record<string, unknown>): SkillMarketItem | undefined {
  if (
    typeof raw.source !== "string" ||
    typeof raw.skillId !== "string" ||
    typeof raw.name !== "string"
  )
    return undefined;
  const source = raw.source.trim();
  return {
    id: `${source}/${raw.skillId}`,
    source,
    skillId: raw.skillId,
    name: raw.name,
    installs: typeof raw.installs === "number" && Number.isFinite(raw.installs) ? raw.installs : 0,
    ...(typeof raw.installsYesterday === "number"
      ? { installsYesterday: raw.installsYesterday }
      : {}),
    ...(typeof raw.change === "number" ? { change: raw.change } : {}),
    ...(typeof raw.isOfficial === "boolean" ? { isOfficial: raw.isOfficial } : {}),
    ...(Array.isArray(raw.weeklyInstalls) &&
    raw.weeklyInstalls.every((value) => typeof value === "number")
      ? { weeklyInstalls: raw.weeklyInstalls }
      : {}),
    installable: /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u.test(source),
  };
}

async function fetchText(url: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { "user-agent": "YanBan skills manager" },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchSearchItems(
  query: string,
): Promise<{ readonly items: SkillMarketItem[]; readonly note: string }> {
  const url = `${SEARCH_ENDPOINT}?q=${encodeURIComponent(query)}&limit=100`;
  const response = await fetchText(url);
  const raw: unknown = JSON.parse(response);
  const skills =
    typeof raw === "object" && raw !== null && Array.isArray((raw as { skills?: unknown }).skills)
      ? (raw as { skills: unknown[] }).skills
      : [];
  return {
    items: skills
      .map((item) => toItem(item as Record<string, unknown>))
      .filter((item): item is SkillMarketItem => item !== undefined),
    note: "搜索使用 skills.sh 公开搜索接口（fuzzy）",
  };
}

export async function listMarketSkills(input: {
  readonly tab: SkillMarketTab;
  readonly query?: string | undefined;
  readonly source?: string | undefined;
}): Promise<SkillMarketResult> {
  const query = input.query?.trim() ?? "";
  const source = input.source?.trim() ?? "";
  const cacheKey = `${input.tab}\u0000${query}\u0000${source}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return { ok: true, view: cached.value };
  try {
    let items: SkillMarketItem[];
    const limitations: string[] = [];
    if (query.length > 0) {
      const result = await fetchSearchItems(query);
      items = result.items;
      limitations.push(result.note);
    } else {
      const html = await fetchText(PAGE_ENDPOINTS[input.tab]);
      items = parseInitialSkills(html)
        .map(toItem)
        .filter((item): item is SkillMarketItem => item !== undefined);
      limitations.push("榜单来自 skills.sh 公开页面内嵌数据");
    }
    if (source.length > 0)
      items = items.filter((item) => item.source.toLowerCase() === source.toLowerCase());
    items.sort((a, b) =>
      input.tab === "all"
        ? b.installs - a.installs
        : (b.change ?? b.installsYesterday ?? b.installs) -
          (a.change ?? a.installsYesterday ?? a.installs),
    );
    const view: SkillMarketView = {
      tab: input.tab,
      query,
      items,
      sources: [...new Set(items.map((item) => item.source))].sort(),
      limitations,
    };
    cache.set(cacheKey, { at: Date.now(), value: view });
    return { ok: true, view };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "无法读取 skills.sh 市场" };
  }
}
