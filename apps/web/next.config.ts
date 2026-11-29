import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  transpilePackages: [
    "@disbursement/shared",
    "@disbursement/validation",
    "@disbursement/contracts",
  ],
};

export default nextConfig;
