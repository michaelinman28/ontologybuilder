/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "true" in the GitHub Pages build: no reasoner service there */
  readonly VITE_HOSTED?: string
}
