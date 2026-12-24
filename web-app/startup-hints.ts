import type { Plugin } from 'vite';

/**
 * What the start page always loads, but only finds out about one step at a time: main.tsx imports App, then the
 * storage check, then storage activation, and App asks for the data files once it renders. Naming them in the HTML
 * lets the browser fetch all of it at once instead of paying a network round trip per step.
 */
const STARTUP_MODULES = ['src/App.tsx', 'src/workspace/storage-sharing.ts', 'src/workspace/activation-entry.tsx'];

interface BuiltChunk {
  readonly type: 'chunk';
  readonly fileName: string;
  readonly facadeModuleId: string | null;
  readonly isEntry: boolean;
  readonly imports: readonly string[];
  readonly viteMetadata?: { readonly importedCss: ReadonlySet<string> };
}
type BuiltFiles = Readonly<Record<string, BuiltChunk | { readonly type: 'asset' }>>;

/** The script and stylesheet files the start page needs beyond the ones its HTML already names. */
export function startupFiles(files: BuiltFiles, html: string): { readonly scripts: string[]; readonly styles: string[] } {
  const chunks = Object.values(files).filter((file): file is BuiltChunk => file.type === 'chunk');
  const scripts = new Set<string>();
  const styles = new Set<string>();
  const visit = (fileName: string): void => {
    const chunk = chunks.find((candidate) => candidate.fileName === fileName);
    if (!chunk || scripts.has(fileName)) return;
    scripts.add(fileName);
    for (const style of chunk.viteMetadata?.importedCss ?? []) styles.add(style);
    chunk.imports.forEach(visit);
  };
  for (const module of STARTUP_MODULES) {
    const chunk = chunks.find(({ facadeModuleId }) => facadeModuleId?.replaceAll('\\', '/').endsWith(`/web-app/${module}`));
    if (!chunk) throw new Error(`${module} no longer has its own chunk. Update STARTUP_MODULES in web-app/startup-hints.ts.`);
    visit(chunk.fileName);
  }
  const unnamed = (fileName: string): boolean => !html.includes(fileName);
  return { scripts: [...scripts].filter(unnamed), styles: [...styles].filter(unnamed) };
}

/** Adds the hints to the built index.html, and the cache rule Cloudflare reads for the content-hashed files. */
export function startupHints(dataFiles: readonly string[]): Plugin {
  return {
    name: 'startup-hints',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, { bundle }) {
        if (!bundle) return [];
        const { scripts, styles } = startupFiles(bundle as unknown as BuiltFiles, html);
        const link = (attrs: Record<string, string | boolean>) => ({ tag: 'link', attrs, injectTo: 'head' as const });
        return [
          ...scripts.map((file) => link({ rel: 'modulepreload', crossorigin: true, href: `/${file}` })),
          ...styles.map((file) => link({ rel: 'preload', as: 'style', crossorigin: true, href: `/${file}` })),
          // Low priority: on a slow connection the scripts that draw the page go first.
          ...dataFiles.map((file) => link({ rel: 'preload', as: 'fetch', crossorigin: true, fetchpriority: 'low', href: `/${file}` })),
        ];
      },
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: '_headers', source: '/assets/*\n  Cache-Control: public, max-age=604800\n' });
    },
  };
}
