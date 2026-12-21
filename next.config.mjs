import { contentSecurityPolicy } from './src/lib/securityPolicy.mjs';
const commonHeaders=[
 {key:'X-Content-Type-Options',value:'nosniff'},
 {key:'Referrer-Policy',value:'strict-origin-when-cross-origin'},
 {key:'Permissions-Policy',value:'camera=(), microphone=(), geolocation=()'},
];
/** @type {import('next').NextConfig} */
const nextConfig = {
 reactStrictMode:true,
 experimental:{serverComponentsExternalPackages:['@electric-sql/pglite']},
 async headers(){return [
  {source:'/:path*',headers:commonHeaders},
  {source:'/:path((?!embed(?:/|$)).*)',headers:[{key:'X-Frame-Options',value:'DENY'},{key:'Content-Security-Policy',value:contentSecurityPolicy()}]},
 ];},
};
export default nextConfig;
