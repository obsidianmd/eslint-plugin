import type { ESLint, Linter } from "eslint";

// The config ESLint resolves for a file, as the type the test reads it as.
// ESLint 9 types calculateConfigForFile() as any. ESLint 10.16 types it as
// CalculatedConfig, whose language is an object rather than Linter.Config's
// string, so a direct cast no longer compiles. It gives undefined for a file
// no config matches.
export async function configForFile<T = Linter.Config>(eslint: ESLint, filePath: string): Promise<T> {
    return (await eslint.calculateConfigForFile(filePath)) as T;
}
