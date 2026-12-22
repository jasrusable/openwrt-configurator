// The parts of QuickJS's built-in `std` and `os` modules the platform uses.
// See https://bellard.org/quickjs/quickjs.html#Standard-library

declare const scriptArgs: string[];

declare module "std" {
  interface FILE {
    puts(s: string): void;
    write(buffer: ArrayBuffer, position: number, length: number): number;
    read(buffer: ArrayBuffer, position: number, length: number): number;
    readAsString(maxSize?: number): string;
    seek(offset: number, whence: number): number;
    fileno(): number;
    /** Says nothing of how it went: `error` does. */
    flush(): void;
    /** Whether a write to it has failed. */
    error(): boolean;
    close(): number;
  }
  const out: FILE;
  const err: FILE;
  const SEEK_SET: number;
  function open(
    filename: string,
    flags: string,
    errorObj?: { errno?: number }
  ): FILE | null;
  function fdopen(fd: number, flags: string): FILE | null;
  function tmpfile(errorObj?: { errno?: number }): FILE | null;
  function getenv(name: string): string | undefined;
  function getenviron(): Record<string, string>;
  function exit(code: number): never;
  function strerror(errno: number): string;
}

// Not `declare module "os"`: @types/node already owns that name, so qjs.ts
// imports it and casts to this interface instead.
interface QuickJsOs {
  platform: string;
  WNOHANG: number;
  SIGTERM: number;
  SIGINT: number;
  /** Call `handler` (in the event loop) when `signal` arrives; null restores the default. */
  signal(signal: number, handler: (() => void) | null): void;
  O_RDONLY: number;
  O_TRUNC: number;
  S_IFMT: number;
  S_IFDIR: number;
  exec(args: string[], options?: QuickJsExecOptions): number;
  waitpid(pid: number, options: number): [number, number];
  kill(pid: number, signal: number): number;
  setTimeout(fn: () => void, ms: number): unknown;
  /** mtime in ms. */
  stat(path: string): [{ mode: number; uid: number; size: number; mtime: number } | null, number];
  /** stat of a symlink itself, not what it names. */
  lstat(path: string): [{ mode: number; uid: number } | null, number];
  mkdir(path: string, mode?: number): number;
  remove(path: string): number;
  realpath(path: string): [string, number];
  rename(oldPath: string, newPath: string): number;
  readdir(path: string): [string[], number];
  O_WRONLY: number;
  O_CREAT: number;
  O_EXCL: number;
  open(path: string, flags: number, mode?: number): number;
  close(fd: number): number;
}

type QuickJsExecOptions = {
  block?: boolean;
  usePath?: boolean;
  file?: string;
  cwd?: string;
  stdin?: number;
  stdout?: number;
  stderr?: number;
  env?: Record<string, string>;
};
