/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_WS_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface AppReleaseHighlight {
  readonly label: string;
  readonly detail: string;
}

interface AppReleaseMeta {
  readonly version: string;
  readonly date: string;
  readonly title: string;
  readonly revisionId: string;
  readonly buildStamp: string;
  readonly highlights: readonly AppReleaseHighlight[];
}

declare const __APP_RELEASE_META__: AppReleaseMeta;
