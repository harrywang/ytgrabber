import { NextRequest, NextResponse } from "next/server";
import { getApiKeySource, setApiKey, clearApiKey, maskKey, CONFIG_PATH } from "@/lib/settings";

/** Reports whether a key is stored — never returns the key itself. */
export async function GET() {
  const { key, source } = getApiKeySource();
  return NextResponse.json({
    hasKey: Boolean(key),
    maskedKey: key ? maskKey(key) : null,
    source,
    configPath: CONFIG_PATH,
  });
}

export async function POST(request: NextRequest) {
  try {
    const { openaiApiKey } = await request.json();

    if (typeof openaiApiKey !== "string" || !openaiApiKey.trim()) {
      return NextResponse.json({ error: "API key is required" }, { status: 400 });
    }

    setApiKey(openaiApiKey.trim());
    return NextResponse.json({ hasKey: true, maskedKey: maskKey(openaiApiKey.trim()) });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to save API key";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE() {
  try {
    clearApiKey();
    return NextResponse.json({ hasKey: false, maskedKey: null });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to remove API key";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
