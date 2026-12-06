declare module "sql.js" {
  export default function initDb(opts?: any): Promise<{
    run(sql: string): void;
    prepare(sql: string): { run(values: unknown[]): void; finalize(): void };
    export(): Uint8Array;
  }>;
}
