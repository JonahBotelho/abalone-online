declare module 'node:url' {
  export function fileURLToPath(url: URL): string;
  export function pathToFileURL(path: string): URL;
}
