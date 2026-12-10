import { RuleTester } from "@typescript-eslint/rule-tester";
import preferCheckCallbackRule from "../../lib/rules/commands/preferCheckCallback.js";

const ruleTester = new RuleTester();

ruleTester.run("prefer-check-callback", preferCheckCallbackRule, {
    valid: [
        {
            name: "checkCallback is allowed",
            code: `
                this.addCommand({
                    id: 'open-sample-modal',
                    name: 'Open sample modal',
                    checkCallback: (checking) => {
                        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
                        if (!view) {
                            return false;
                        }
                        if (!checking) {
                            new SampleModal(this.app).open();
                        }
                        return true;
                    },
                });
            `,
        },
        {
            name: "a guard on a setting is allowed",
            code: `
                this.addCommand({
                    id: 'sync',
                    name: 'Sync',
                    callback: () => {
                        if (!this.settings.apiKey) {
                            new Notice('Set the API key first');
                            return;
                        }
                        sync();
                    },
                });
            `,
        },
        {
            name: "a workspace check after other code is allowed",
            code: `
                this.addCommand({
                    id: 'open-sample-modal',
                    name: 'Open sample modal',
                    callback: () => {
                        log('command');
                        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
                        if (!view) {
                            return;
                        }
                        new SampleModal(this.app).open();
                    },
                });
            `,
        },
        {
            name: "a check after an await is allowed",
            code: `
                this.addCommand({
                    id: 'open-sample-modal',
                    name: 'Open sample modal',
                    callback: async () => {
                        const file = await this.pickFile();
                        if (!this.app.workspace.getActiveFile()) {
                            return;
                        }
                        open(file);
                    },
                });
            `,
        },
        {
            name: "a check that awaits is allowed",
            code: `
                this.addCommand({
                    id: 'open-sample-modal',
                    name: 'Open sample modal',
                    callback: async () => {
                        if (!(await this.canOpen(this.app.workspace.getActiveFile()))) {
                            return;
                        }
                        open();
                    },
                });
            `,
        },
        {
            name: "a guard with an else branch is allowed",
            code: `
                this.addCommand({
                    id: 'toggle',
                    name: 'Toggle',
                    callback: () => {
                        if (!this.app.workspace.getActiveFile()) {
                            return;
                        } else {
                            toggle();
                        }
                    },
                });
            `,
        },
        {
            name: "a branch that does work before returning is allowed",
            code: `
                this.addCommand({
                    id: 'open-today',
                    name: 'Open today',
                    callback: () => {
                        if (!this.app.workspace.getActiveFile()) {
                            const file = createToday();
                            open(file);
                            return;
                        }
                        openNext();
                    },
                });
            `,
        },
        {
            name: "a guard that returns a value is allowed",
            code: `
                this.addCommand({
                    id: 'open-sample-modal',
                    name: 'Open sample modal',
                    callback: () => {
                        if (!this.app.workspace.getActiveFile()) {
                            return false;
                        }
                        open();
                    },
                });
            `,
        },
        {
            name: "a property named after an editorCallback parameter is not editor state",
            code: `
                this.addCommand({
                    id: 'insert-date',
                    name: 'Insert date',
                    editorCallback: (editor) => {
                        if (!this.settings.editor) {
                            return;
                        }
                        editor.replaceSelection(today());
                    },
                });
            `,
        },
        {
            name: "a workspace read inside a nested function is not counted",
            code: `
                this.addCommand({
                    id: 'open-sample-modal',
                    name: 'Open sample modal',
                    callback: () => {
                        const later = () => this.app.workspace.getActiveFile();
                        if (!later) {
                            return;
                        }
                        open(later);
                    },
                });
            `,
        },
        {
            name: "a callback passed by name is not checked",
            code: `
                this.addCommand({
                    id: 'open-sample-modal',
                    name: 'Open sample modal',
                    callback: this.openSampleModal,
                });
            `,
        },
        {
            name: "an expression body is not checked",
            code: `
                this.addCommand({
                    id: 'open-sample-modal',
                    name: 'Open sample modal',
                    callback: () => this.app.workspace.getActiveFile() && open(),
                });
            `,
        },
    ],
    invalid: [
        {
            name: "the issue's example: a callback that returns early without a Markdown view",
            code: `
                this.addCommand({
                    id: 'open-sample-modal-complex',
                    name: 'Open sample modal (complex)',
                    callback: () => {
                        const markdownView = this.app.workspace.getActiveViewOfType(MarkdownView);
                        if (!markdownView) {
                            new Notice('Please open a MarkdownView');
                            return;
                        }
                        new SampleModal(this.app).open();
                    },
                });
            `,
            errors: [
                {
                    messageId: "preferCheck",
                    data: { name: "callback", checkName: "checkCallback" },
                },
            ],
        },
        {
            name: "a workspace read in the guard itself",
            code: `
                this.addCommand({
                    id: 'copy-path',
                    name: 'Copy path',
                    callback() {
                        if (!this.app.workspace.getActiveFile()) return;
                        copyPath();
                    },
                });
            `,
            errors: [
                {
                    messageId: "preferCheck",
                    data: { name: "callback", checkName: "checkCallback" },
                },
            ],
        },
        {
            name: "a guard after a guard on a setting",
            code: `
                this.addCommand({
                    id: 'sync-file',
                    name: 'Sync file',
                    callback: () => {
                        if (!this.settings.apiKey) {
                            return;
                        }
                        const file = this.app.workspace.getActiveFile();
                        if (file === null) {
                            return;
                        }
                        sync(file);
                    },
                });
            `,
            errors: [
                {
                    messageId: "preferCheck",
                    data: { name: "callback", checkName: "checkCallback" },
                },
            ],
        },
        {
            name: "a workspace taken from app by destructuring",
            code: `
                this.addCommand({
                    id: 'copy-path',
                    name: 'Copy path',
                    callback: () => {
                        const { workspace } = this.app;
                        const file = workspace.getActiveFile();
                        if (!file) {
                            return;
                        }
                        copyPath(file);
                    },
                });
            `,
            errors: [
                {
                    messageId: "preferCheck",
                    data: { name: "callback", checkName: "checkCallback" },
                },
            ],
        },
        {
            name: "an editorCallback that returns early without a selection",
            code: `
                this.addCommand({
                    id: 'wrap-selection',
                    name: 'Wrap selection',
                    editorCallback: (editor) => {
                        if (!editor.somethingSelected()) {
                            new Notice('Select some text first');
                            return;
                        }
                        editor.replaceSelection(wrap(editor.getSelection()));
                    },
                });
            `,
            errors: [
                {
                    messageId: "preferCheck",
                    data: { name: "editorCallback", checkName: "editorCheckCallback" },
                },
            ],
        },
        {
            name: "an editorCallback that returns early when the view has no file",
            code: `
                this.addCommand({
                    id: 'copy-link',
                    name: 'Copy link',
                    editorCallback: (editor, ctx) => {
                        const file = ctx.file;
                        if (!file) {
                            return;
                        }
                        copyLink(file);
                    },
                });
            `,
            errors: [
                {
                    messageId: "preferCheck",
                    data: { name: "editorCallback", checkName: "editorCheckCallback" },
                },
            ],
        },
        {
            name: "an async callback whose guard comes before the first await",
            code: `
                this.addCommand({
                    id: 'upload',
                    name: 'Upload',
                    callback: async () => {
                        const file = this.app.workspace.getActiveFile();
                        if (!file) {
                            return;
                        }
                        await upload(file);
                    },
                });
            `,
            errors: [
                {
                    messageId: "preferCheck",
                    data: { name: "callback", checkName: "checkCallback" },
                },
            ],
        },
    ],
});
