declare module '*?worker&url' {
  const url: string;
  export default url;
}
declare module 'espeak-ng' {
  interface Espeak { FS: { readFile(p: string, o: { encoding: 'utf8' }): string } }
  export default function load(o: Record<string, unknown>): Promise<Espeak>;
}
