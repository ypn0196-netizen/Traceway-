import { defaultPort } from '../src/shared/model';
export interface Settings {
  port: number;
  project: string;
  sites: Record<string, string>;
}
export interface Target {
  id: string;
  title: string;
  demo: boolean;
}
export interface Recent {
  at: number;
  id?: string;
  project: string;
  title: string;
  site: string;
}
export interface Status {
  connected: boolean;
  projects: Target[];
  current: string;
  config: Settings;
  recent: Recent[];
  waiting: number;
  error?: string;
}
export const fallback: Settings = { port: defaultPort, project: '', sites: {} };
export const matchesFor = (origin: string) => {
  const url = new URL(origin);
  return url.protocol + '//' + url.hostname + '/*';
};
export const endpoint = (port: number) => 'http://127.0.0.1:' + port;
export function pageSite(url: string | undefined) {
  if (!url || !/^https?:\/\//.test(url)) return '';
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}
export async function settings(): Promise<Settings> {
  const data = await chrome.storage.local.get('settings');
  return data.settings || fallback;
}
