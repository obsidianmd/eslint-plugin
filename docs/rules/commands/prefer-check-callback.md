# obsidianmd/commands/prefer-check-callback

📝 Prefer `checkCallback` and `editorCheckCallback` over a `callback` or `editorCallback` that returns early when the command cannot run.

⚠️ This rule _warns_ in the following configs: ✅ `recommended`, 🇬🇧 `recommendedWithLocalesEn`.

<!-- end auto-generated rule header -->

A command whose `callback` returns early when it cannot run, for example when no Markdown view is
open, still shows in the command palette, and choosing it does nothing or shows a notice. Written
as a `checkCallback`, the same check runs when Obsidian asks whether the command is available, so
the palette offers the command only when it can run.

## What is reported

A `callback` or `editorCallback` written as a function in a command passed to `addCommand()` as an
object literal, whose first statements, apart from variable declarations, are guards of the form
`if (...) { ...; return; }` and one of them checks workspace or editor state: it reads
`workspace`, a parameter of `editorCallback`, or a variable set from one of these before it.

Not reported: a guard that checks anything else, such as a setting; a check after other code, or
after or inside an `await`, since `checkCallback` must answer at once; a guard that returns a value
or has an `else`; and a callback passed by name or defined elsewhere.

## Examples

Incorrect:

```ts
this.addCommand({
    id: "open-sample-modal",
    name: "Open sample modal",
    callback: () => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view) {
            new Notice("Open a note first");
            return;
        }
        new SampleModal(this.app).open();
    },
});
```

Correct:

```ts
this.addCommand({
    id: "open-sample-modal",
    name: "Open sample modal",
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
```

In an `editorCallback`, the check moves to `editorCheckCallback(checking, editor, ctx)`.

## Further reading

- [Conditional commands - Commands](https://docs.obsidian.md/Plugins/User+interface/Commands#Conditional+commands)
