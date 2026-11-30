import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  createPublicClient,
  encodeFunctionData,
  http,
  type Address,
  type Hex,
  type Abi,
} from "viem";

// Opt-in: compiles local fixtures and uses an isolated Anvil, never a live chain.
test(
  "real simulator preserves other assets while detecting outgoing ERC-1155",
  {
    skip: process.env.WALLETCHAN_TEST_ANVIL !== "1",
    timeout: 180_000,
  },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "walletchan-erc1155-"));
    const listener = createServer().listen(0, "127.0.0.1");
    await once(listener, "listening");
    const port = (listener.address() as { port: number }).port;
    await new Promise<void>((resolve) => listener.close(() => resolve()));
    const node = spawn(
      "anvil",
      [
        "--host",
        "127.0.0.1",
        "--port",
        String(port),
        "--chain-id",
        "31337",
        "--silent",
      ],
      { stdio: "ignore" },
    );
    const url = `http://127.0.0.1:${port}`;
    const client = createPublicClient({
      transport: http(url, { retryCount: 0, timeout: 1000 }),
    });
    const rpc = (method: string, params: unknown[]) =>
      client.request({ method, params } as never);
    const local: Record<string, unknown> = {
      "swapTokenList:31337": { tokens: [], fetchedAt: Date.now() },
    };
    const area = (data: Record<string, unknown>) => ({
      async get(keys: string | string[]) {
        return Object.fromEntries(
          (typeof keys === "string" ? [keys] : keys).map((key) => [
            key,
            data[key],
          ]),
        );
      },
      async set(value: Record<string, unknown>) {
        Object.assign(data, value);
      },
    });
    const oldChrome = Object.getOwnPropertyDescriptor(globalThis, "chrome");
    const originalFetch = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const requestUrl =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (!requestUrl.startsWith(`${url}/`) && requestUrl !== url)
        throw new Error("Live network disabled for simulation regression");
      return originalFetch(input, init);
    }) as typeof fetch;
    Object.defineProperty(globalThis, "chrome", {
      configurable: true,
      value: {
        runtime: {
          getURL: (path: string) => `chrome-extension://fixture/${path}`,
        },
        storage: {
          local: area(local),
          sync: area({
            networksInfo: {
              Fixture: { chainId: 31337, rpcUrl: url, isCustom: true },
            },
          }),
          onChanged: { addListener() {} },
        },
      },
    });
    try {
      let ready = false;
      for (let i = 0; i < 60; i++) {
        try {
          await client.getChainId();
          ready = true;
          break;
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      }
      assert.ok(ready, "local node started");
      await cp(
        new URL("./fixtures/SimulationAssets.sol", import.meta.url),
        join(dir, "SimulationAssets.sol"),
      );
      execFileSync(
        "forge",
        [
          "build",
          "--root",
          dir,
          "--contracts",
          ".",
          "--out",
          "out",
          "--evm-version",
          "cancun",
        ],
        { stdio: "pipe" },
      );
      const fixtures: Record<string, { address: Address; abi: Abi }> = {};
      for (const [index, name] of [
        "Fixture1155",
        "Fixture20",
        "Fixture721",
        "FixtureRouter",
        "FixtureMulticall",
      ].entries()) {
        const artifact = JSON.parse(
          await readFile(
            join(dir, "out", "SimulationAssets.sol", `${name}.json`),
            "utf8",
          ),
        );
        const address = (
          name === "FixtureMulticall"
            ? "0xcA11bde05977b3631167028862bE2a173976CA11"
            : `0x${String(index + 3).repeat(40)}`
        ) as Address;
        await rpc("anvil_setCode", [address, artifact.deployedBytecode.object]);
        fixtures[name] = { address, abi: artifact.abi };
      }
      const { simulateAssetChanges } = await import(
        "../../src/chrome/simulation/singleSimulation"
      );
      const { simulateBatchAssetChanges } = await import(
        "../../src/chrome/simulation/batchSimulation"
      );
      const { simulateBatchAssetChangesNonAtomic } = await import(
        "../../src/chrome/simulation/nonAtomicBatch"
      );
      const { simulateSafeAssetChanges } = await import(
        "../../src/chrome/simulation/safeSimulation"
      );
      const { callSimulatorWithLogs } = await import(
        "../../src/chrome/simulation/simulatorCall"
      );
      const { SIMULATOR_ABI } = await import(
        "../../src/chrome/simulation/simulatorContract"
      );
      const { buildIsolatedSimulatorOverride } = await import(
        "../../src/chrome/simulation/simulatorOverride"
      );
      const owner: Address = "0x1111111111111111111111111111111111111111";
      const peer: Address = "0x2222222222222222222222222222222222222222";
      const token = fixtures.Fixture1155.address;
      const preflight = await client.multicall({
        multicallAddress: fixtures.FixtureMulticall.address,
        contracts: [
          {
            address: fixtures.Fixture20.address,
            abi: fixtures.Fixture20.abi,
            functionName: "balanceOf",
            args: [owner],
          },
        ],
      });
      assert.equal(
        preflight[0].status,
        "success",
        String(preflight[0].status === "failure" ? preflight[0].error : ""),
      );
      const { getSimulationClient } = await import(
        "../../src/chrome/simulation/client"
      );
      const productionClient = await getSimulationClient(31337);
      const { preflightAssetCandidates } = await import(
        "../../src/chrome/erc20CandidatePreflight"
      );
      assert.deepEqual(
        await preflightAssetCandidates(
          productionClient!,
          31337,
          owner,
          [fixtures.Fixture20.address],
          fixtures.FixtureMulticall.address,
        ),
        [fixtures.Fixture20.address],
      );
      const encoded = (name: string, fn: string, args: unknown[]) => ({
        to: fixtures[name].address,
        data: encodeFunctionData({
          abi: fixtures[name].abi,
          functionName: fn,
          args,
        }),
        value: "0x0",
      });
      const outgoing = encoded("Fixture1155", "safeTransferFrom", [
        owner,
        peer,
        7n,
        3n,
        "0x",
      ]);
      const incoming = encoded("Fixture1155", "safeTransferFrom", [
        peer,
        owner,
        7n,
        5n,
        "0x",
      ]);
      const run = (call: { to: string; data: Hex; value?: string }) =>
        simulateAssetChanges({ ...call, from: owner, chainId: 31337 }, owner, {
          includeApprovals: false,
        });

      await t.test(
        "single sends and receives use exact IDs and quantities",
        async () => {
          const out = await run(outgoing),
            into = await run(incoming);
          assert.equal(out.txSuccess, true);
          assert.equal(out.simulationFailed, false);
          assert.equal(out.tokenChanges[0]?.direction, "out");
          assert.equal(out.tokenChanges[0]?.rawDelta, "-3");
          assert.equal(out.tokenChanges[0]?.nft?.tokenId, "7");
          assert.equal(into.tokenChanges.length, 1);
          assert.equal(into.tokenChanges[0]?.nft?.amount, "5");
          assert.ok(into.tokenChanges[0]?.nft?.tokenUri?.startsWith("data:"));
        },
      );
      await t.test(
        "batch transfer, nested calls, round trips and caught reverts",
        async () => {
          const batch = await run(
            encoded("Fixture1155", "safeBatchTransferFrom", [
              owner,
              peer,
              [7n, 9n],
              [3n, 8n],
              "0x",
            ]),
          );
          assert.deepEqual(
            batch.tokenChanges.map((entry) => entry.rawDelta),
            ["-3", "-8"],
          );
          const nested = await run(
            encoded("FixtureRouter", "nested", [token, peer]),
          );
          assert.equal(nested.tokenChanges[0]?.rawDelta, "-3");
          const roundTrip = await run(
            encoded("FixtureRouter", "roundTrip", [token, peer]),
          );
          assert.deepEqual(roundTrip.tokenChanges, []);
          const caught = await run(
            encoded("FixtureRouter", "caught", [token, peer]),
          );
          assert.deepEqual(
            caught.tokenChanges.map((entry) => [
              entry.nft?.tokenId,
              entry.rawDelta,
            ]),
            [["9", "-2"]],
          );
          const revert = await run(
            encoded("FixtureRouter", "failAfterTransfer", [token, owner, peer]),
          );
          assert.equal(revert.txSuccess, false);
          assert.deepEqual(revert.tokenChanges, []);
        },
      );
      await t.test(
        "mixed atomic, non-atomic and Safe previews preserve ERC-20/ERC-721/native changes",
        async () => {
          const calls = [
            outgoing,
            encoded("Fixture20", "transfer", [peer, 2n * 10n ** 18n]),
            encoded("Fixture721", "safeTransferFrom", [owner, peer, 1n]),
            encoded("Fixture721", "safeTransferFrom", [peer, owner, 2n]),
            { to: peer, data: "0x" as Hex, value: "0x1" },
          ];
          for (const preview of [
            () =>
              simulateBatchAssetChanges(calls, owner, 31337, {
                includeApprovals: false,
              }),
            () => simulateBatchAssetChangesNonAtomic(calls, owner, 31337),
            () => simulateSafeAssetChanges(calls, owner, undefined, 31337),
          ]) {
            const result = await preview();
            assert.deepEqual(
              await preflightAssetCandidates(
                productionClient!,
                31337,
                owner,
                [
                  fixtures.Fixture20.address,
                  fixtures.Fixture721.address,
                  token,
                ],
                fixtures.FixtureMulticall.address,
              ),
              [fixtures.Fixture20.address, fixtures.Fixture721.address, token],
              "multicall still reads all token standards after preview",
            );
            assert.equal(result.simulationFailed, false);
            assert.equal(result.txSuccess, true);
            assert.equal(result.nativeChange?.rawDelta, "-1");
            assert.equal(
              result.tokenChanges.find(
                (entry) => entry.address.toLowerCase() === token,
              )?.rawDelta,
              "-3",
            );
            assert.equal(
              result.tokenChanges.find(
                (entry) =>
                  entry.address.toLowerCase() === fixtures.Fixture20.address,
              )?.rawDelta,
              "-2000000000000000000",
            );
            // Hook receipt remains detailed even when ERC-721 count nets to zero.
            assert.equal(
              result.tokenChanges.find(
                (entry) => entry.nft?.standard === "erc721",
              )?.nft?.tokenId,
              "2",
            );
          }
        },
      );
      await t.test(
        "Ledger/Trezor/Bankr/local signer addresses share the same unsigned preview",
        async () => {
          for (const [index, type] of [
            "privateKey",
            "seedPhrase",
            "ledger",
            "trezor",
            "bankr",
            "impersonator",
          ].entries()) {
            const sender =
              `0x${(index + 10).toString(16).repeat(40)}` as Address;
            local.accounts = [{ id: type, type, address: sender }];
            const call = encoded("Fixture1155", "safeTransferFrom", [
              sender,
              peer,
              7n,
              3n,
              "0x",
            ]);
            const result = await simulateAssetChanges(
              { ...call, from: sender, chainId: 31337 },
              sender,
              { includeApprovals: false },
            );
            assert.equal(result.tokenChanges[0]?.rawDelta, "-3", type);
          }
        },
      );
      await t.test(
        "real callTracer works when simulateV1 is unavailable",
        async () => {
          const tracerClient = createPublicClient({
            transport: http(url, { retryCount: 0 }),
          });
          const request = tracerClient.request.bind(tracerClient);
          tracerClient.request = (async (args: any, options: any) => {
            if (args.method === "eth_simulateV1") throw { code: -32601 };
            return request(args, options);
          }) as typeof tracerClient.request;
          const result = await callSimulatorWithLogs(tracerClient, {
            account: owner,
            to: owner,
            gas: 10_000_000n,
            data: encodeFunctionData({
              abi: SIMULATOR_ABI,
              functionName: "simulate",
              args: [outgoing.to, 0n, outgoing.data, [token]],
            }),
            stateOverride: [
              buildIsolatedSimulatorOverride(owner, 100_000n * 10n ** 18n),
            ],
          });
          assert.equal(result.erc1155Deltas?.[0].delta, -3n);
        },
      );
    } finally {
      globalThis.fetch = originalFetch;
      if (oldChrome) Object.defineProperty(globalThis, "chrome", oldChrome);
      else Reflect.deleteProperty(globalThis, "chrome");
      if (node.exitCode === null) {
        const exited = once(node, "exit");
        node.kill("SIGTERM");
        await exited;
      }
      await rm(dir, { recursive: true, force: true });
    }
  },
);
