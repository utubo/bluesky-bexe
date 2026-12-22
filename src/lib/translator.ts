import { fetch } from '@tauri-apps/plugin-http';

const DEFAULT_LINGVA_INSTANCES = [
  'https://lingva.lunar.icu',
  'https://translate.plausibility.cloud',
  'https://lingva.ml',
];

function normalizeLang(lang: string | null, fallback = 'en'): string {
  const raw = (lang ?? '').trim();
  if (!raw) return fallback;

  // Replace '_' with '-' (e.g. "zh_CN" -> "zh-CN") and take primary subtag
  const primary = raw.replace(/_/g, '-').split('-')[0]?.toLowerCase();
  return primary || fallback;
}

function getOsDefaultLang(fallback = 'en'): string {
  if (typeof window === 'undefined') {
    return fallback;
  }

  const candidate =
    navigator.languages?.[0] ||
    navigator.language ||
    Intl.DateTimeFormat().resolvedOptions().locale;

  return normalizeLang(candidate, fallback);
}

function sanitizeText(text: string, maxLen = 450): string {
  return text
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

async function tryLingva(
  query: string,
  targetLang: string,
  sourceLang: string,
  instances: string[]
): Promise<string> {
  const encodedQuery = encodeURIComponent(query);
  const errors: string[] = [];

  for (const rawBase of instances) {
    const baseUrl = rawBase.replace(/\/+$/, '');
    const url = `${baseUrl}/api/v1/${encodeURIComponent(sourceLang)}/${encodeURIComponent(targetLang)}/${encodedQuery}`;

    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });

      if (!response.ok) {
        errors.push(`${baseUrl}: HTTP ${response.status}`);
        continue;
      }

      const data = await response.json();
      if (typeof data?.translation === 'string') {
        return data.translation;
      }

      errors.push(`${baseUrl}: unexpected response payload`);
    } catch (err) {
      errors.push(`${baseUrl}: ${String(err)}`);
    }
  }

  throw new Error(`Lingva failed:\n${errors.join('\n')}`);
}

async function tryMyMemory(
  query: string,
  targetLang: string,
  sourceLang: string
): Promise<string> {
  // MyMemory requires an explicit source language rather than "auto"
  const src = sourceLang === 'auto' || sourceLang === targetLang ? 'en' : sourceLang;
  const pair = `${encodeURIComponent(src)}|${encodeURIComponent(targetLang)}`;
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(query)}&langpair=${pair}`;

  const response = await fetch(url, { method: 'GET' });
  if (!response.ok) {
    throw new Error(`MyMemory HTTP ${response.status}`);
  }

  const data = await response.json();
  const translated = data?.responseData?.translatedText;
  if (typeof translated !== 'string') {
    throw new Error('MyMemory unexpected response payload');
  }

  return translated;
}

export async function translate(
  text: string,
  targetLang: string = '',
  sourceLang: string = 'auto',
  instances: string[] = DEFAULT_LINGVA_INSTANCES
): Promise<string> {
  const query = sanitizeText(text);
  if (!query) return '';

  const resolvedTarget = normalizeLang(targetLang || getOsDefaultLang());
  const resolvedSource = normalizeLang(sourceLang, 'auto');

  try {
    return await tryLingva(query, resolvedTarget, resolvedSource, instances);
  } catch (lingvaErr) {
    try {
      return await tryMyMemory(query, resolvedTarget, resolvedSource);
    } catch (myMemoryErr) {
      throw new Error(
        `All translation providers failed.\n${String(lingvaErr)}\nMyMemory: ${String(myMemoryErr)}`
      );
    }
  }
}
