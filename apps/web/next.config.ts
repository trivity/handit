import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  // @handit/db and @handit/shared are consumed as raw TS source (their package
  // exports point at .ts files), so Next must transpile them.
  transpilePackages: ["@handit/db", "@handit/shared"],
  turbopack: {
    resolveExtensions: [".ts", ".tsx", ".js", ".jsx", ".json", ".mjs"],
  },
  webpack(webpackConfig) {
    // These TS-source packages use ESM-style ".js" import specifiers
    // (e.g. import "./schema.js" inside schema's own client.ts). Teach
    // webpack to resolve a ".js" specifier to the ".ts" source on disk.
    webpackConfig.resolve.extensionAlias = {
      ...webpackConfig.resolve.extensionAlias,
      ".js": [".ts", ".tsx", ".js", ".jsx"],
    };
    return webpackConfig;
  },
};

export default config;
