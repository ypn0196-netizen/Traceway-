import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export const clientNotices = new Map();
async function collectNotices(input) {
  if (!input.replaceAll('\\', '/').includes('node_modules/')) return;
  let dir = dirname(input);
  while (dirname(dir) !== dir) {
    const info = await readFile(join(dir, 'package.json'), 'utf8')
      .then(JSON.parse)
      .catch(() => undefined);
    if (info?.name) {
      if (clientNotices.has(info.name) || info.name === 'lucide-react') return;
      for (const file of ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENSE-MIT']) {
        const text = await readFile(join(dir, file), 'utf8').catch(() => undefined);
        if (text) {
          clientNotices.set(info.name, text);
          return;
        }
      }
      if (info.name === 'react-compiler-runtime')
        clientNotices.set(info.name, await readFile('node_modules/react/LICENSE', 'utf8'));
      else throw Error('缺少依赖许可文件 ' + info.name);
      return;
    }
    dir = dirname(dir);
  }
}

// DSH supplies React and its factory-local require. Bundle only our own slot code.
export async function clientSource() {
  const source = await readFile('plugin/client.js', 'utf8');
  const marker = '/* TRACEWAY_CHAT_BUNDLE */';
  if (!source.includes(marker)) throw Error('缺少聊天扩展入口');
  const result = await build({
    entryPoints: ['src/client/canvas.tsx'],
    bundle: true,
    format: 'cjs',
    platform: 'browser',
    target: 'chrome116',
    external: ['react', 'react-dom'],
    write: false,
    charset: 'utf8',
    jsx: 'transform',
    jsxFactory: 'React.createElement',
    jsxFragment: 'React.Fragment',
    tsconfigRaw: { compilerOptions: { jsx: 'react' } },
    minify: true,
    legalComments: 'eof',
    metafile: true,
  });
  await Promise.all(
    [...new Set(Object.keys(result.metafile.inputs).map((path) => dirname(path)))].map((dir) =>
      collectNotices(join(dir, 'entry')),
    ),
  );
  const css = await readFile('node_modules/@xyflow/react/dist/style.css', 'utf8');
  const code = result.outputFiles[0].text.replace('__TRACEWAY_XY_CSS__', () =>
    JSON.stringify('@scope (.tc-native) {\n' + css + '\n}').slice(1, -1),
  );
  return source.replace(
    marker,
    () =>
      '{ const module = { exports:{} }; const exports=module.exports;\n' +
      code +
      '\nmountChat = module.exports.mount; }',
  );
}
