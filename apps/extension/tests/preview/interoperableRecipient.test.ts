import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { chromium } from "@playwright/test";

const base = "0x2222222222222222222222222222222222222222";
test("ERC-7828 discards stale chain/address responses and clears reused inputs synchronously", { timeout: 60_000 }, async () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const cacheDir = await mkdtemp(path.join(tmpdir(), "walletchan-interop-hook-"));
  const server = await createServer({
    // Prebundle fixture dependencies so discovery cannot reload the page and
    // discard the deliberately unresolved requests during this race test.
    optimizeDeps: { include: ["react", "react-dom/client", "viem", "viem/ens"], noDiscovery: true },
    root, cacheDir, configFile: false, logLevel: "error", resolve: { alias: { "@": path.join(root, "src") } },
    server: { host: "127.0.0.1", port: 0 },
    plugins: [{
      name: "interop-race-fixture",
      resolveId(id) { if (id === "/interop.js") return id; },
      load(id) { if (id === "/interop.js") return `
        import React from 'react';import {createRoot} from 'react-dom/client';
        import {useInteroperableRecipient} from '/src/hooks/useInteroperableRecipient.ts';
        window.pending=[];
        function App(){const [input,setInput]=React.useState('alice.eth@base');const [enabled,setEnabled]=React.useState(true);
          window.setInput=setInput;window.setEnabled=setEnabled;
          const result=useInteroperableRecipient(input,enabled);window.result=result;
          return React.createElement('pre',null,JSON.stringify(result));}
        createRoot(document.getElementById('root')).render(React.createElement(App));
      `; },
      transform(_source,id){if(id.endsWith('/lib/erc7828Resolution.ts'))return `
        export const resolveInteroperableChain=(parsed)=>new Promise(resolve=>window.pending.push({kind:'chain',parsed,resolve}));
        export const resolveInteroperableAddress=(parsed,chainId)=>new Promise(resolve=>window.pending.push({kind:'address',parsed,chainId,resolve}));
      `;},
      configureServer(instance){instance.middlewares.use((req,res,next)=>{
        if(req.url!=='/interop')return next();res.setHeader('content-type','text/html');
        res.end('<div id="root"></div><script type="module" src="/interop.js"></script>');
      });},
    }],
  });
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    await server.listen();browser=await chromium.launch({headless:true,channel:"chrome"});
    const page=await browser.newPage();page.setDefaultTimeout(10_000);
    await page.goto(`http://127.0.0.1:${(server.httpServer!.address() as {port:number}).port}/interop`);
    await page.waitForFunction(()=>(window as any).pending.length===1);
    await page.evaluate(()=>(window as any).setInput('bob.eth@ethereum'));
    await page.waitForFunction(()=>(window as any).pending.length===2);
    await page.evaluate(()=>(window as any).pending[0].resolve(8453));
    assert.equal(await page.evaluate(()=>(window as any).result.chainId),null);
    await page.evaluate(()=>(window as any).pending[1].resolve(1));
    await page.waitForFunction(()=>(window as any).pending.length===3);
    await page.evaluate(()=>(window as any).setInput('alice.eth@base'));
    await page.waitForFunction(()=>(window as any).pending.length===4);
    await page.evaluate(()=>(window as any).pending[3].resolve(8453));
    await page.waitForFunction(()=>(window as any).pending.length===5);
    await page.evaluate((address)=>(window as any).pending[4].resolve(address),base);
    await page.waitForFunction((address)=>(window as any).result.address===address,base);
    await page.evaluate(()=>(window as any).pending[2].resolve('0x1111111111111111111111111111111111111111'));
    assert.equal(await page.evaluate(()=>(window as any).result.address),base);
    await page.evaluate(()=>(window as any).setInput('alice.eth@'));
    await page.waitForFunction(()=>Boolean((window as any).result.error));
    assert.equal(await page.evaluate(()=>(window as any).result.address),null);
    await page.evaluate(()=>(window as any).setInput('alice.eth@base'));
    await page.waitForFunction(()=>(window as any).result.isResolving);
    assert.equal(await page.evaluate(()=>(window as any).result.address),null);
    await page.evaluate(()=>(window as any).setEnabled(false));
    await page.waitForFunction(()=>(window as any).result.active===false);
    assert.equal(await page.evaluate(()=>(window as any).result.address),null);
  } finally { await browser?.close();await server.close();await rm(cacheDir,{recursive:true,force:true}); }
});
