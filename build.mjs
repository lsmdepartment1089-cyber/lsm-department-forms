import { cp, mkdir, writeFile } from 'node:fs/promises';

const url = new URL(process.env.SUPABASE_URL || '');
const key = process.env.SUPABASE_PUBLISHABLE_KEY?.trim();
if (url.protocol !== 'https:' || url.href !== url.origin + '/' || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(key || '')) {
  throw new Error('Set SUPABASE_URL to the HTTPS project origin and SUPABASE_PUBLISHABLE_KEY to its sb_publishable_ key.');
}
await mkdir('dist', { recursive: true });
await cp('site', 'dist', { recursive: true });
await writeFile('dist/config.js', 'window.lsmConfig = ' + JSON.stringify({url: url.origin, key}) + ';\n');
