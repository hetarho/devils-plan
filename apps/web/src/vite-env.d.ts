/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The commit SHA of the build (PLAY-14); unset in development. */
  readonly VITE_BUILD_VERSION?: string;
}
