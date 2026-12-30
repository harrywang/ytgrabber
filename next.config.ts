import type { NextConfig } from "next";
import packageJson from "./package.json";

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_APP_VERSION: packageJson.version },
  ...(process.env.STANDALONE === "true" ? { output: "standalone" as const } : {}),
  outputFileTracingExcludes: {
    "*": ["./dist-electron/**", "./electron/server/**"],
  },
};

export default nextConfig;
