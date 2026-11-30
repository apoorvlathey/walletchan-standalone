import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { chromium } from "@playwright/test";

test("image fallbacks wait for failure and legacy favicon URLs never fetch", async () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const cacheDir = await mkdtemp(path.join(tmpdir(), "walletchan-favicon-"));
  const server = await createServer({
    root, cacheDir, configFile: false, logLevel: "error",
    resolve: { alias: { "@": path.join(root, "src") } },
    server: { host: "127.0.0.1", port: 0 },
    plugins: [{
      name: "favicon-privacy-fixture",
      resolveId(id) { if (id === "/favicon-fixture.js") return id; },
      load(id) {
        if (id !== "/favicon-fixture.js") return;
        return `
          import React from 'react'; import {createRoot} from 'react-dom/client';
          import {ChakraProvider} from '@chakra-ui/react';
          import SafeImage from '/src/components/SafeImage.tsx';
          import Dapp3SiteIcon from '/src/components/Dapp3Browser/Dapp3SiteIcon.tsx';
          window.requests = []; window.pending = {};
          window.chrome = {
            storage: {local: {get: async () => ({})}, onChanged: {addListener(){},removeListener(){}}},
            runtime: {sendMessage(message, callback) {
              window.requests.push(message.url); window.pending[message.url] = callback;
            }},
          };
          function App() {
            const [sources,setSources] = React.useState({src:'https://icons.example/primary.png',fallbackSrc:'https://icons.example/backup.png',kind:'safe'});
            window.setSources = setSources;
            const props = {...sources, label:'Fallback', fallback:React.createElement('span',{id:'letter'},'F'),alt:'Site icon'};
            return React.createElement(ChakraProvider,null,
              sources.kind === 'safe' ? React.createElement(SafeImage,props) : React.createElement(Dapp3SiteIcon,props));
          }
          createRoot(document.getElementById('root')).render(React.createElement(App));
        `;
      },
      configureServer(instance) {
        instance.middlewares.use((req,res,next) => {
          if (req.url === '/missing.png') { res.statusCode=404; res.end(); return; }
          if (req.url !== '/favicon-fixture') return next();
          res.setHeader('content-type','text/html');
          res.end('<div id="root"></div><script type="module" src="/favicon-fixture.js"></script>');
        });
      },
    }],
  });
  await server.listen();
  const browser = await chromium.launch({headless:true});
  try {
    const page = await browser.newPage();
    const external: string[] = [];
    await page.route('**/*', route => {
      if (new URL(route.request().url()).hostname === '127.0.0.1') return route.continue();
      external.push(route.request().url()); return route.abort();
    });
    const address = server.httpServer!.address() as {port:number};
    await page.goto(`http://127.0.0.1:${address.port}/favicon-fixture`);
    const requests = () => page.evaluate(() => (window as any).requests as string[]);
    const sources = (src: string, fallbackSrc: string, kind = 'safe') => page.evaluate(
      value => (window as any).setSources(value), {src,fallbackSrc,kind},
    );
    const settle = (url: string, dataUrl: string | null) => page.evaluate(
      ({url,dataUrl}) => (window as any).pending[url]({dataUrl}), {url,dataUrl},
    );
    const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
    await page.waitForFunction(() => (window as any).requests.length === 1);
    assert.deepEqual(await requests(), ['https://icons.example/primary.png']);
    await settle('https://icons.example/primary.png', pixel);
    await page.waitForFunction(() => document.querySelector('img')?.getAttribute('src')?.startsWith('data:image/png'));
    assert.equal((await requests()).includes('https://icons.example/backup.png'), false);
    for (const kind of ['safe','browser']) {
      const primary = `https://icons.example/${kind}-fails.png`;
      const fallback = `https://icons.example/${kind}-backup.png`;
      await sources(primary, fallback, kind);
      await page.waitForFunction(url => !!(window as any).pending[url], primary);
      assert.equal((await requests()).includes(fallback), false);
      await settle(primary, null);
      await page.waitForFunction(url => !!(window as any).pending[url], fallback);
      await settle(fallback, null);
      await page.waitForFunction(() => !!document.querySelector('#letter,.site-letter'));
    }
    await sources('/missing.png', 'https://icons.example/dom-backup.png');
    await page.waitForFunction(() => !!(window as any).pending['https://icons.example/dom-backup.png']);
    await settle('https://icons.example/dom-backup.png', pixel);
    await page.waitForFunction(() => document.querySelector('img')?.getAttribute('src')?.startsWith('data:image/png'));
    await sources('https://t1.gstatic.com/faviconV2?url=https://private.example', pixel);
    await page.waitForFunction(() => document.querySelector('img')?.getAttribute('src')?.startsWith('data:image/png'));
    assert.equal((await requests()).some(url => /gstatic|google/.test(url)), false);
    assert.deepEqual(external, []);
  } finally {
    await browser.close(); await server.close(); await rm(cacheDir,{recursive:true,force:true});
  }
});
