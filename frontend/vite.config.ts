import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import fs from 'fs'
import crypto from 'crypto'

const rootDir = fs.realpathSync?.native ? fs.realpathSync.native(__dirname) : __dirname

function cleanReleaseLine(text: string): string {
  return text
    .replace(/\s*\((?:`[^`]+`(?:,\s*)?)+\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/^[^\w\d]+/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function readReleaseMeta() {
  let version = '4.9.4';
  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(rootDir, './package.json'), 'utf8'));
    if (pkg?.version) version = String(pkg.version);
  } catch {}

  let date = '';
  let title = 'Platform Update';
  let rawSection = '';
  const highlights: Array<{ label: string; detail: string }> = [];

  try {
    const changelog = fs.readFileSync(path.resolve(rootDir, '../CHANGELOG.md'), 'utf8');
    const sections = changelog.split(/(?=^###\s+\[)/m);
    for (const sec of sections) {
      const m = sec.trim().match(/^###\s+\[([^\]]+)\]\s*(?:-\s*([0-9-]+))?(?:\s*\(([^)]+)\))?/);
      if (m) {
        if (m[1]) version = m[1].trim();
        date = (m[2] || '').trim();
        title = (m[3] || title).trim();
        rawSection = sec.trim();
        break;
      }
    }
    if (rawSection) {
      for (const line of rawSection.split(/\r?\n/).slice(1)) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('- ')) continue;
        const body = trimmed.slice(2).trim();
        const colonIdx = body.indexOf(':');
        const label = cleanReleaseLine(colonIdx >= 0 ? body.slice(0, colonIdx) : 'Update');
        let detail = cleanReleaseLine(colonIdx >= 0 ? body.slice(colonIdx + 1) : body);
        if (label.toLowerCase().startsWith('signed play store') || detail.toLowerCase().includes('sha-256')) continue;
        if (detail.length > 150) detail = detail.slice(0, 147).replace(/[\s,.;]+$/, '') + '...';
        if (label && detail) highlights.push({ label, detail });
        if (highlights.length >= 4) break;
      }
    }
  } catch {}

  const digestSource = `${version}|${title}|` + highlights.map((h) => `${h.label}:${h.detail}`).join('|');
  const revHash = crypto.createHash('sha256').update(digestSource).digest('hex').slice(0, 8);
  return {
    version,
    date,
    title,
    revisionId: `${version}-${revHash}`,
    buildStamp: `${date || '2026-12-23'}-v${version}-${revHash}`,
    highlights,
  };
}

const APP_RELEASE_META = readReleaseMeta();

function asyncStylesheetPlugin() {
  return {
    name: 'async-main-stylesheet',
    enforce: 'post' as const,
    transformIndexHtml(html: string, ctx: { bundle?: Record<string, any> }) {
      let out = html.replace(
        /<link\s+[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']*assets\/[^"']+\.css)["'][^>]*>/gi,
        (match, href) => {
          const corsAttr = /\bcrossorigin\b/i.test(match) ? ' crossorigin' : '';
          return (
            `<link rel="preload" as="style"${corsAttr} href="${href}" />` +
            `<link rel="stylesheet"${corsAttr} href="${href}" media="print" onload="this.media='all'" data-main-css />` +
            `<noscript><link rel="stylesheet"${corsAttr} href="${href}" /></noscript>`
          );
        }
      );

      // Warm LoginPage JS & CSS in parallel with main entry (eliminates Hop 3 waterfall on /)
      if (ctx?.bundle) {
        const extraTags: string[] = [];
        for (const fileName of Object.keys(ctx.bundle)) {
          if (/^assets\/LoginPage-[^/]+\.js$/.test(fileName)) {
            extraTags.push(`<link rel="modulepreload" crossorigin href="/${fileName}" />`);
          } else if (/^assets\/LoginPage-[^/]+\.css$/.test(fileName)) {
            extraTags.push(`<link rel="preload" as="style" crossorigin href="/${fileName}" />`);
          }
        }
        if (extraTags.length > 0) {
          out = out.replace('</head>', `  ${extraTags.join('')}\n</head>`);
        }
      }
      return out;
    },
  };
}

export default defineConfig({
  define: {
    __APP_RELEASE_META__: JSON.stringify(APP_RELEASE_META),
  },
  plugins: [
    react(),
    asyncStylesheetPlugin(),
  ],
  resolve: {
    alias: {
      '@': path.resolve(rootDir, './src'),
      'react/jsx-runtime': path.resolve(rootDir, './node_modules/react/jsx-runtime'),
      'react/jsx-dev-runtime': path.resolve(rootDir, './node_modules/react/jsx-dev-runtime'),
      'react': path.resolve(rootDir, './node_modules/react'),
      'react-dom': path.resolve(rootDir, './node_modules/react-dom'),
      'framer-motion': path.resolve(rootDir, './node_modules/framer-motion/dist/cjs/index.js'),
    },
    dedupe: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
  },
  server: {
    host: true,
    port: 3000,
    fs: {
      strict: false,
      allow: ['..', 'F:/', 'E:/']
    },
    headers: {
      'Permissions-Policy': 'publickey-credentials-create=*, publickey-credentials-get=*'
    },
    proxy: {
      '/api': {
        target: process.env.VITE_API_URL || 'http://127.0.0.1:8000',
        changeOrigin: true,
        secure: false,
        configure: (proxy, _options) => {
          proxy.on('error', (err, _req, res) => {
            if (['ECONNRESET', 'ECONNABORTED', 'EPIPE'].includes((err as any)?.code)) return;
            if (res && 'writeHead' in res && !res.headersSent) {
              try {
                res.writeHead(503, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Backend service unavailable or starting up', detail: err.message }));
              } catch { }
            }
          });
        },
      },
      '/ws': {
        target: process.env.VITE_API_URL || 'http://127.0.0.1:8000',
        ws: true,
        changeOrigin: true,
        secure: false,
        configure: (proxy, _options) => {
          proxy.on('error', (err: any) => {
            // Silently absorb transient disconnects / socket resets
            if (['ECONNRESET', 'ECONNABORTED', 'EPIPE'].includes(err?.code)) return;
          });
          proxy.on('proxyReqWs', (proxyReq, _req, socket) => {
            if (proxyReq) proxyReq.on('error', () => { });
            if (socket) socket.on('error', () => { });
          });
          (proxy as any).on('open', (proxySocket: any) => {
            if (proxySocket) proxySocket.on('error', () => { });
          });
        },
      },
    },
    watch: {
      ignored: [
        /dist-electron/,
        /win-unpacked/,
        /\.pak$/,
        /\.tmp/,
        /android/,
        /\.apk$/,
        /\.git/,
        /dist\//,
        /release/,
        '**/android/**',
        '**/*.apk',
        '**/public/*.apk',
        '**/.git/**',
        '**/dist/**',
        '**/dist-electron/**',
        '**/dist-electron*/**',
        '**/win-unpacked/**',
        '**/win-unpacked*/**',
        '**/release/**',
        '**/releases/**',
      ]
    }
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1000,
    modulePreload: {
      polyfill: false,
      resolveDependencies: (_filename, deps) =>
        deps.filter(
          (dep) =>
            !dep.includes('vendor-exceljs') &&
            !dep.includes('vendor-charts') &&
            !dep.includes('vendor-firebase') &&
            !dep.includes('vendor-firebase-firestore') &&
            !dep.includes('vendor-markdown') &&
            !dep.includes('vendor-emoji-picker') &&
            !dep.includes('vendor-authn') &&
            !dep.includes('canonical-roster-data') &&
            !dep.includes('app-firebase-services') &&
            !dep.includes('app-components-reports') &&
            !dep.includes('app-components-settings') &&
            !dep.includes('app-components-ai')
        ),
    },
    // Disable sourcemaps in production for smaller output & faster builds
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          // ── Vendor splits ──────────────────────────────────────────────────
          if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/')) {
            return 'vendor-react';
          }
          if (id.includes('node_modules/framer-motion')) {
            return 'vendor-framer';
          }
          if (id.includes('node_modules/lucide-react')) {
            return 'vendor-icons';
          }
          if (id.includes('node_modules/recharts') || id.includes('node_modules/d3-') || id.includes('node_modules/victory-')) {
            return 'vendor-charts';
          }
          if (id.includes('node_modules/emoji-picker-react')) {
            return 'vendor-emoji-picker';
          }
          if (id.includes('node_modules/firebase/firestore')) {
            return 'vendor-firebase-firestore';
          }
          if (id.includes('node_modules/firebase/')) {
            return 'vendor-firebase';
          }
          if (id.includes('node_modules/axios') || id.includes('node_modules/@tanstack/react-query') || id.includes('node_modules/@capacitor')) {
            return 'vendor-core';
          }
          if (id.includes('node_modules/exceljs')) {
            return 'vendor-exceljs';
          }
          if (id.includes('node_modules/react-markdown') || id.includes('node_modules/remark-') || id.includes('node_modules/micromark') || id.includes('node_modules/unist-') || id.includes('node_modules/mdast-')) {
            return 'vendor-markdown';
          }
          if (id.includes('node_modules/react-window')) {
            return 'vendor-window';
          }
          if (id.includes('node_modules/@simplewebauthn')) {
            return 'vendor-authn';
          }
          // ── Isolated Heavy Component Splits (Zero Circular Chunks) ──────────
          if (id.includes('/src/components/reports/') || id.includes('/src/components/ReportPreview') || id.includes('/src/components/WeeklyIntelligenceReport') || id.includes('/src/components/TneaCutoffReport')) {
            return 'app-components-reports';
          }
          if (id.includes('/src/components/AccountProfileSettings') || id.includes('/src/components/StaffVerificationSection') || id.includes('/src/components/SecurityActivitySection') || id.includes('/src/components/NotificationPreferencesSection')) {
            return 'app-components-settings';
          }
          if (id.includes('/src/components/AIAssistantWidget')) {
            return 'app-components-ai';
          }
          // Shared modal/drawer primitives isolated from app-state so Framer Motion stays out of unauthenticated /
          if (id.includes('/src/components/CollegeLogo')) {
            return 'app-state';
          }
          if (
            id.includes('/src/components/SwipeHandle') ||
            id.includes('/src/components/GlobalModalBackdrop') ||
            id.includes('/src/components/HelpSupportHub') ||
            id.includes('/src/components/NotificationSoundSelect')
          ) {
            return 'app-ui-shared';
          }
          if (id.includes('node_modules/clsx') || id.includes('node_modules/tailwind-merge')) {
            return 'app-state';
          }
          // Isolate Firebase wrapper modules so unauthenticated initial load never pulls 196KB vendor-firebase
          if (id.includes('/src/services/firebase') || id.includes('/src/services/googleAuth')) {
            return 'app-firebase-services';
          }
          if (id.includes('/src/context/') || id.includes('/src/hooks/')) {
            return 'app-state';
          }
          // Shared services, utils, types, API layer, and stores (bundled together to eliminate circular chunking)
          if (
            id.includes('/src/services/') ||
            id.includes('/src/lib/') ||
            id.includes('/src/stores/') ||
            id.includes('/src/utils/') ||
            id.includes('/src/types/')
          ) {
            return 'app-core-services';
          }
          // Large static roster dataset — isolated so initial bundle doesn't load 1MB JSON
          if (id.includes('/src/data/canonicalRosterData')) {
            return 'canonical-roster-data';
          }
          // Shared static data / templates
          if (id.includes('/src/data/')) {
            return 'app-data';
          }
        },
      },
    },
    // Use esbuild for ultra-fast and reliable minification
    minify: 'esbuild',
  },
  esbuild: {
    drop: ['console', 'debugger'],
    legalComments: 'none',
  },
  optimizeDeps: {
    include: [
      'react',
      'react-dom',
      'react-dom/client',
      'react/jsx-runtime',
      'react/jsx-dev-runtime',
      'framer-motion',
      'lucide-react',
      'axios',
      'clsx',
      'tailwind-merge',
      'recharts',
      'firebase/app',
      'firebase/auth',
      'firebase/firestore',
      'firebase/storage',
      'firebase/messaging',
      '@tanstack/react-query',
      '@capacitor/app',
      '@capacitor/browser',
      '@capacitor/core',
      '@capacitor/filesystem',
      '@capacitor/local-notifications',
      '@capacitor/push-notifications',
      '@capacitor/share',
      '@capgo/capacitor-native-biometric',
      '@simplewebauthn/browser',
      'exceljs',
      'qrcode.react',
      'react-easy-crop',
      'react-markdown',
      'react-window',
      'remark-gfm',
    ],
  },
})
