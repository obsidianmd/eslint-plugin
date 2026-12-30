import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { RuleTester } from "@typescript-eslint/rule-tester";
import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import plugin from "../lib/index.js";
import { noDeprecatedOptions } from "../lib/ruleOptions.js";
import type { PluginManifest } from "../lib/types/manifest.js";

// The recommended config runs typescript-eslint's no-deprecated with an allow
// list (#175). Run the rule with exactly the options the config sets, so the
// test follows the config rather than restating it.
type RuleEntry = string | [string, ...unknown[]];

// The entry from the block for TypeScript files: the non-code blocks turn the
// rule off through disableTypeChecked.
function configuredOptions(): unknown[] {
	let entry: RuleEntry | undefined;
	for (const block of plugin.configs.recommended) {
		const value = block.rules?.["@typescript-eslint/no-deprecated"] as RuleEntry | undefined;
		if (value !== undefined && block.files?.includes("**/*.{ts,cts,mts,tsx}")) {
			entry = value;
		}
	}
	return Array.isArray(entry) ? entry.slice(1) : [];
}

function manifestWith(minAppVersion: unknown): PluginManifest {
	return { minAppVersion } as unknown as PluginManifest;
}

const rule = (tseslint.plugin as unknown as { rules: Record<string, Parameters<RuleTester["run"]>[1]> }).rules[
	"no-deprecated"
];
// This repo's manifest.json has minAppVersion 0.15.0.
const options = configuredOptions();
const declarativeOptions = noDeprecatedOptions(manifestWith("1.13.0"));

// SettingTab#display() is `@deprecated Since 1.13.0` in the obsidian typings
// installed here (1.14.4). A tab that overrides display() inherits the tag.
const SETTING_TAB_CALLS = {
	"this.display() in a tab that overrides display()": `
		import { PluginSettingTab } from "obsidian";
		class MyTab extends PluginSettingTab {
			display(): void {}
			refresh(): void { this.display(); }
		}
	`,
	"this.display() in a tab that does not override it": `
		import { PluginSettingTab } from "obsidian";
		class MyTab extends PluginSettingTab {
			refresh(): void { this.display(); }
		}
	`,
	"super.display()": `
		import { PluginSettingTab } from "obsidian";
		class MyTab extends PluginSettingTab {
			display(): void { super.display(); }
		}
	`,
	"display() on a PluginSettingTab from elsewhere": `
		import { PluginSettingTab } from "obsidian";
		declare const tab: PluginSettingTab;
		tab.display();
	`,
};

new RuleTester().run("no-deprecated as configured", rule, {
	valid: [
		{
			name: "caretRangeFromPoint is allowed as the fallback for caretPositionFromPoint",
			code: "document.caretRangeFromPoint(0, 0);",
			options,
		},
		{
			name: "caretRangeFromPoint is allowed on any Document",
			code: "declare const doc: Document;\ndoc.caretRangeFromPoint(0, 0);",
			options,
		},
		...Object.entries(SETTING_TAB_CALLS).map(([name, code]) => ({
			name: `${name} is allowed below minAppVersion 1.13`,
			code,
			options,
		})),
		{
			name: "caretRangeFromPoint stays allowed from minAppVersion 1.13",
			code: "document.caretRangeFromPoint(0, 0);",
			options: declarativeOptions,
		},
	],
	invalid: [
		{
			name: "other deprecated DOM APIs are still reported",
			code: "document.execCommand('copy');",
			options,
			errors: [{ messageId: "deprecatedWithReason" }],
		},
		{
			name: "other deprecated obsidian methods are still reported",
			code: `
				import { Workspace } from "obsidian";
				declare const workspace: Workspace;
				workspace.splitActiveLeaf();
			`,
			options,
			errors: [{ messageId: "deprecatedWithReason" }],
		},
		{
			name: "other deprecated obsidian statics are still reported",
			code: `
				import { Component, MarkdownRenderer } from "obsidian";
				declare const el: HTMLElement;
				declare const component: Component;
				void MarkdownRenderer.renderMarkdown("text", el, "", component);
			`,
			options,
			errors: [{ messageId: "deprecatedWithReason" }],
		},
		...Object.entries(SETTING_TAB_CALLS).map(([name, code]) => ({
			name: `${name} is reported from minAppVersion 1.13`,
			code,
			options: declarativeOptions,
			errors: [{ messageId: "deprecatedWithReason" as const }],
		})),
		{
			name: "a plugin's own deprecated instanceOf() is still reported",
			code: `
				class Shape {
					/** @deprecated Use kind. */
					instanceOf(): boolean { return true; }
				}
				new Shape().instanceOf();
			`,
			options,
			errors: [{ messageId: "deprecatedWithReason" }],
		},
	],
});

describe("noDeprecatedOptions", () => {
	function allows(name: string, manifest: PluginManifest | null): boolean {
		const [{ allow }] = noDeprecatedOptions(manifest);
		return allow.some((specifier) => specifier.name === name);
	}

	function allowsDisplay(manifest: PluginManifest | null): boolean {
		return allows("display", manifest);
	}

	it("allows display() when minAppVersion is below 1.13.0", () => {
		assert.strictEqual(allowsDisplay(manifestWith("1.12.7")), true);
		assert.strictEqual(allowsDisplay(manifestWith("0.15.0")), true);
		assert.strictEqual(allowsDisplay(manifestWith("1.13.0-beta.1")), true);
	});

	it("does not allow display() from minAppVersion 1.13.0", () => {
		assert.strictEqual(allowsDisplay(manifestWith("1.13.0")), false);
		assert.strictEqual(allowsDisplay(manifestWith("1.14.4")), false);
		assert.strictEqual(allowsDisplay(manifestWith("1.13")), false);
		assert.strictEqual(allowsDisplay(manifestWith(1.13)), false);
	});

	it("allows display() when minAppVersion is unknown or invalid, like the settings-tab rules", () => {
		assert.strictEqual(allowsDisplay(null), true);
		assert.strictEqual(allowsDisplay({} as PluginManifest), true);
		assert.strictEqual(allowsDisplay(manifestWith("latest")), true);
	});

	it("allows instanceOf() until minAppVersion 1.16.0, and when it is unknown or invalid", () => {
		for (const manifest of [null, manifestWith("latest"), manifestWith("1.15.9"), manifestWith("1.16.0-beta.1")]) {
			assert.strictEqual(allows("instanceOf", manifest), true);
		}
		for (const minAppVersion of ["1.16.0", "1.16", "1.16.2"]) {
			assert.strictEqual(allows("instanceOf", manifestWith(minAppVersion)), false);
		}
	});

	it("always allows caretRangeFromPoint", () => {
		for (const manifest of [null, manifestWith("1.12.7"), manifestWith("1.13.0")]) {
			const [{ allow }] = noDeprecatedOptions(manifest);
			assert.ok(allow.some((specifier) => specifier.name === "caretRangeFromPoint"));
		}
	});
});

// The obsidian typings installed here do not have the tag that 1.16.0 adds to
// instanceOf(), so lint a project whose obsidian package declares it that way.
describe("no-deprecated on instanceOf() with the obsidian 1.16 typings", () => {
	const code = [
		`import "obsidian";`,
		`export const onNode = (node: Node) => node.instanceOf(HTMLElement);`,
		`export const onEvent = (event: UIEvent) => event.instanceOf(MouseEvent);`,
	].join("\n");
	let dir: string;

	before(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "no-deprecated-instance-of-"));
		const obsidian = path.join(dir, "node_modules", "obsidian");
		fs.mkdirSync(obsidian, { recursive: true });
		fs.writeFileSync(
			path.join(obsidian, "package.json"),
			JSON.stringify({ name: "obsidian", version: "1.16.0", types: "obsidian.d.ts" }),
		);
		fs.writeFileSync(path.join(obsidian, "obsidian.d.ts"), `
			declare global {
				interface Node {
					/** @deprecated Since 1.16.0. */
					instanceOf<T>(type: { new (): T }): this is T;
				}
				interface UIEvent {
					/** @deprecated Since 1.16.0. */
					instanceOf<T>(type: { new (...data: any[]): T }): this is T;
				}
			}
			export {};
		`);
		fs.writeFileSync(path.join(dir, "tsconfig.json"), JSON.stringify({
			compilerOptions: { strict: true, target: "es2022", module: "commonjs", lib: ["es2022", "dom"], types: [] },
			include: ["main.ts"],
		}));
		fs.writeFileSync(path.join(dir, "main.ts"), code);
	});

	after(() => {
		fs.rmSync(dir, { recursive: true, force: true });
	});

	function reportedLines(minAppVersion: string): number[] {
		const messages = new Linter({ cwd: dir }).verify(
			code,
			[{
				files: ["**/*.ts"],
				languageOptions: {
					parser: tseslint.parser,
					parserOptions: { project: "./tsconfig.json", tsconfigRootDir: dir, disallowAutomaticSingleRunInference: true },
				},
				plugins: { "@typescript-eslint": tseslint.plugin },
				rules: { "@typescript-eslint/no-deprecated": ["error", ...noDeprecatedOptions(manifestWith(minAppVersion))] },
			}],
			path.join(dir, "main.ts"),
		);
		assert.deepStrictEqual(messages.filter((m) => m.fatal).map((m) => m.message), []);
		return messages.map((m) => m.line);
	}

	it("allows it at minAppVersion 1.15.9 and with an unreadable one", () => {
		assert.deepStrictEqual(reportedLines("1.15.9"), []);
		assert.deepStrictEqual(reportedLines("latest"), []);
	});

	it("reports it from minAppVersion 1.16.0", () => {
		assert.deepStrictEqual(reportedLines("1.16.0"), [2, 3]);
	});
});
