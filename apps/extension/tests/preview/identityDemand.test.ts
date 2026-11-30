import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { chromium } from "@playwright/test";

/** Exercise the actual seed picker, with only network/Chrome boundaries replaced. */
test("seed picker paints immediately and only discovers all balances on explicit demand", async () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const cacheDir = await mkdtemp(path.join(tmpdir(), "walletchan-seed-picker-"));
  const server = await createServer({
    root, cacheDir, configFile: false, logLevel: "error",
    resolve: { alias: { "@": path.join(root, "src") } },
    server: { host: "127.0.0.1", port: 0 },
    plugins: [{
      name: "seed-demand-fixture",
      resolveId(id) { if (id === "/seed-fixture.js") return id; },
      load(id) {
        if (id !== "/seed-fixture.js") return;
        return `
          import React from 'react';
          import {createRoot} from 'react-dom/client';
          import {ChakraProvider} from '@chakra-ui/react';
          import SeedAddressPicker from '/src/components/SeedAddressPicker.tsx';
          window.calls = []; window.active = 0; window.maxActive = 0; window.identitiesRequested = [];
          const items = Array.from({length: 5}, (_,index) => ({index,address:'0x'+String(index+1).padStart(40,'0'),exists:false}));
          window.chrome = {
            runtime: {getURL: p => location.origin+'/'+p, onMessage: {addListener(){},removeListener(){}},
              sendMessage: (message, callback) => {
                const result = message.type === 'previewSeedAddresses' ? {success:true,items} : [];
                if (callback) {queueMicrotask(() => callback(result)); return;}
                return Promise.resolve(result);
              }},
            storage: {onChanged: {addListener(){},removeListener(){}}}
          };
          createRoot(document.getElementById('root')).render(React.createElement(ChakraProvider,null,
            React.createElement(SeedAddressPicker,{title:'Choose addresses',isSubmitting:false,source:{kind:'existingGroup',seedGroupId:'fixture',existingIndices:[]},onBack(){},onSubmit(){},variant:'onboarding'})));
        `;
      },
      transform(_source, id) {
        if (id.endsWith('/lib/ensIdentityCache.ts')) return `
          export const ensIdentityKey = (a,c) => c+':'+a;
          export const getEnsIdentityCache = async () => ({});
          export const isCacheValid = () => false;
          export const resolveAndCacheIdentity = async () => ({name:null,avatar:null});
          export const resolveAndCacheIdentities = async (addresses) => {
            window.identitiesRequested.push(...addresses);
            return new Map(addresses.map(a => [a,{name:null,avatar:null}]));
          };
        `;
        if (id.endsWith('/chrome/portfolio/api.ts')) return `
          export const fetchPortfolioSummary = async (address, signal) => {
            window.calls.push(address); window.active++; window.maxActive = Math.max(window.active, window.maxActive);
            try {
              await new Promise((resolve,reject) => {
                const timer = setTimeout(resolve,100);
                signal.addEventListener('abort',()=>{clearTimeout(timer);reject(new DOMException('cancelled','AbortError'));},{once:true});
              });
              return {totalValueUsd:123};
            } finally {window.active--;}
          };
        `;
      },
      configureServer(instance) {
        instance.middlewares.use((req,res,next) => {
          if (req.url !== '/seed-fixture') return next();
          res.setHeader('content-type','text/html');
          res.end('<div id="root"></div><script type="module" src="/seed-fixture.js"></script>');
        });
      },
    }],
  });
  await server.listen();
  const browser = await chromium.launch({headless:true,channel:"chrome"});
  try {
    const page = await browser.newPage({viewport:{width:400,height:720}});
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${(server.httpServer!.address() as {port:number}).port}/seed-fixture`);
    await page.getByRole('button',{name:'Check all balances'}).waitFor();
    await page.waitForFunction(() => (window as any).calls.length === 1 && (window as any).active === 0);
    assert.equal(await page.evaluate(() => (window as any).calls.length),1);
    assert.equal(await page.locator('[role="checkbox"]').count(),5);
    const uncheckedRow = await page.locator('[role="checkbox"]').nth(1).innerText();
    assert.equal(uncheckedRow.includes('—'), false);
    assert.equal(uncheckedRow.includes('$'), false);
    await page.getByRole('button',{name:'Check all balances'}).click();
    await page.waitForFunction(() => (window as any).calls.length === 5 && (window as any).active === 0);
    assert.equal(await page.evaluate(() => (window as any).maxActive),1);
    assert.equal(await page.evaluate(() => new Set((window as any).calls).size),5);
    assert.equal(await page.getByRole('button',{name:'Check all balances'}).isEnabled(),true);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await server.close(); await rm(cacheDir,{recursive:true,force:true}); }
});
