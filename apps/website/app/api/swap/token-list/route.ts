import { NextRequest, NextResponse } from "next/server";
import { resolveMetaMaskTokenIcon } from "./metamaskTokenIcon";
import { getTokenListData } from "./tokenListData";
import { PLATFORM_IDS } from "./platformIds";

/**
 * Mirrors the extension's price/logo metadata map, including custom-network
 * chains that 0x supports even when they are not built-in wallet networks.
 */
const SUPPORTED_CHAIN_IDS = new Set(Object.keys(PLATFORM_IDS).map(Number));

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const chainIdStr = searchParams.get("chainId");
  const tokenAddress = searchParams.get("address");

  if (!chainIdStr || !/^\d+$/.test(chainIdStr)) {
    return NextResponse.json(
      { error: "Missing or invalid chainId parameter" },
      { status: 400 },
    );
  }

  const chainId = parseInt(chainIdStr, 10);
  if (!Number.isSafeInteger(chainId) || chainId <= 0) {
    return NextResponse.json(
      { error: "Invalid chainId parameter" },
      { status: 400 },
    );
  }

  if (tokenAddress !== null) {
    if (!/^0x[a-fA-F0-9]{40}$/.test(tokenAddress)) {
      return NextResponse.json(
        { error: "Invalid token address" },
        { status: 400 },
      );
    }
    const logoUrl = await resolveMetaMaskTokenIcon(chainId, tokenAddress);
    return NextResponse.json(
      { logoUrl },
      {
        headers: {
          "Cache-Control": logoUrl
            ? "public, max-age=3600"
            : "public, max-age=300",
        },
      },
    );
  }

  if (!SUPPORTED_CHAIN_IDS.has(chainId)) {
    return NextResponse.json(
      { error: `Swap not supported for chainId ${chainId}` },
      { status: 400 },
    );
  }

  try {
    const { data, stale } = await getTokenListData(chainId);
    return NextResponse.json(data, {
      headers: { "Cache-Control": stale ? "public, max-age=300" : "public, max-age=3600" },
    });
  } catch (error) {
    console.error("Token list fetch error:", error);
    return NextResponse.json(
      { error: "Failed to fetch token list" },
      { status: 502 },
    );
  }
}
