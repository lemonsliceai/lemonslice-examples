import type { NextConfig } from "next";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.dirname(fileURLToPath(import.meta.url));

const nextConfig: NextConfig = {
  // Use this folder as the root even if a parent folder has its own lockfile.
  turbopack: { root: projectRoot },
};

export default nextConfig;
