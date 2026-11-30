import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { chromium } from "@playwright/test";

test("closed pickers read cache only, scrolling requests visible rows, closing releases demand", async () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const cacheDir = await mkdtemp(path.join(tmpdir(), "walletchan-visible-identities-"));
  const server = await createServer({
    root, cacheDir, configFile: false, logLevel: "error",
    resolve: { alias: { "@": path.join(root, "src") } }, server: { host: "127.0.0.1", port: 0 },
    plugins: [{
      name: "identity-visibility-fixture",
      resolveId(id) { if (id === "/visibility.js") return id; },
      load(id) {
        if (id !== "/visibility.js") return;
        return `
          import React from 'react'; import {createRoot} from 'react-dom/client';
          import {useEnsIdentities} from '/src/hooks/useEnsIdentities.ts';
          import {useVisibleIdentityAddresses} from '/src/hooks/useVisibleIdentityAddresses.ts';
          const addresses = [1,2,3].map(i=>'0x'+String(i).padStart(40,'0'));
          window.requested=[]; window.cancelled=[];
          window.chrome={runtime:{sendMessage:async()=>[],onMessage:{addListener(){},removeListener(){}}},storage:{onChanged:{addListener(){},removeListener(){}}}};
          function App(){
            const root=React.useRef(null); const [open,setOpen]=React.useState(false); window.setOpen=setOpen;
            const visible=useVisibleIdentityAddresses(root,open);
            const {identities}=useEnsIdentities(addresses,1,{resolveAddresses:visible});
            return React.createElement('div',null,
              React.createElement('span',{id:'cached'},identities.get(addresses[2])?.name),
              React.createElement('div',{ref:root,id:'rows',style:{height:80,overflowY:'auto',display:open?'block':'none'}},
                ...addresses.map(address=>React.createElement('div',{key:address,'data-identity-address':address,style:{height:80}},address))));
          }
          createRoot(document.getElementById('root')).render(React.createElement(App));
        `;
      },
      transform(_source,id){
        if(id.endsWith('/lib/ensIdentityCache.ts')) return `
          export const ensIdentityKey=(a,c)=>c+':'+a;
          export const isCacheValid=()=>false;
          export const getEnsIdentityCache=async()=>({'1:0x0000000000000000000000000000000000000003':{name:'cached.eth',avatar:null,resolvedAt:1}});
          export const resolveAndCacheIdentity=async()=>({name:null,avatar:null});
          export const resolveAndCacheIdentities=(addresses,chain,options)=>{
            window.requested.push(...addresses);
            return new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>{
              window.cancelled.push(...addresses);reject(new DOMException('Cancelled','AbortError'));
            },{once:true}));
          };
        `;
      },
      configureServer(instance){instance.middlewares.use((req,res,next)=>{
        if(req.url!=='/visibility')return next(); res.setHeader('content-type','text/html');
        res.end('<div id="root"></div><script type="module" src="/visibility.js"></script>');
      });},
    }],
  });
  await server.listen();
  const browser=await chromium.launch({headless:true,channel:"chrome"});
  try{
    const page=await browser.newPage();
    await page.goto(`http://127.0.0.1:${(server.httpServer!.address() as {port:number}).port}/visibility`);
    await page.waitForFunction(()=>document.getElementById('cached')?.textContent==='cached.eth');
    assert.deepEqual(await page.evaluate(()=>(window as any).requested),[]);
    await page.evaluate(()=>(window as any).setOpen(true));
    await page.waitForFunction(()=>(window as any).requested.length===1);
    assert.equal(await page.evaluate(()=>(window as any).requested[0]),'0x0000000000000000000000000000000000000001');
    await page.locator('#rows').evaluate(element=>element.scrollTop=80);
    await page.waitForFunction(()=>(window as any).requested.length===2);
    assert.equal(await page.evaluate(()=>(window as any).requested[1]),'0x0000000000000000000000000000000000000002');
    await page.evaluate(()=>(window as any).setOpen(false));
    await page.waitForFunction(()=>(window as any).cancelled.length===2);
    assert.equal(await page.locator('#cached').textContent(),'cached.eth');
  }finally{await browser.close();await server.close();await rm(cacheDir,{recursive:true,force:true});}
});
