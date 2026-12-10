import { TSESTree } from "@typescript-eslint/utils";
import { docsUrl, ruleCreator } from "../../ruleCreator.js";

const CHECK_NAMES: Record<string, string> = {
    callback: "checkCallback",
    editorCallback: "editorCheckCallback",
};

type FunctionNode = TSESTree.ArrowFunctionExpression | TSESTree.FunctionExpression;

// `if (!view) { new Notice("..."); return; }`: no `else`, ends in a bare `return`.
function isGuard(statement: TSESTree.Statement): statement is TSESTree.IfStatement {
    if (statement.type !== TSESTree.AST_NODE_TYPES.IfStatement || statement.alternate !== null) {
        return false;
    }
    const body =
        statement.consequent.type === TSESTree.AST_NODE_TYPES.BlockStatement
            ? statement.consequent.body
            : [statement.consequent];
    const last = body.at(-1);
    return (
        last?.type === TSESTree.AST_NODE_TYPES.ReturnStatement &&
        last.argument === null &&
        body.slice(0, -1).every((s) => s.type === TSESTree.AST_NODE_TYPES.ExpressionStatement)
    );
}

export default ruleCreator({
    meta: {
        type: "suggestion" as const,
        docs: {
            description:
                "Prefer `checkCallback` and `editorCheckCallback` over a `callback` or `editorCallback` that returns early when the command cannot run.",
            url: docsUrl("prefer-check-callback", "commands"),
        },
        messages: {
            preferCheck:
                "'{{name}}' returns early when the workspace or editor does not allow the command, but the command palette still offers it. Move the check to '{{checkName}}' and return false there, so the command is offered only when it can run.",
        },
        schema: [],
    },
    defaultOptions: [],
    create(context) {
        // Whether `node`, outside the functions nested in it, has a node that matches `test`.
        function someNode(node: TSESTree.Node, test: (current: TSESTree.Node) => boolean): boolean {
            if (test(node)) {
                return true;
            }
            if (
                node.type === TSESTree.AST_NODE_TYPES.FunctionExpression ||
                node.type === TSESTree.AST_NODE_TYPES.ArrowFunctionExpression
            ) {
                return false;
            }
            return (context.sourceCode.visitorKeys[node.type] ?? []).some((key) => {
                const child: unknown = (node as unknown as Record<string, unknown>)[key];
                return (Array.isArray(child) ? child : [child]).some(
                    (item: unknown) =>
                        item !== null &&
                        typeof item === "object" &&
                        "type" in item &&
                        someNode(item as TSESTree.Node, test),
                );
            });
        }

        function awaits(node: TSESTree.Node): boolean {
            return someNode(node, (current) => current.type === TSESTree.AST_NODE_TYPES.AwaitExpression);
        }

        // Reads `workspace`, or one of `stateNames`, the variables that hold workspace or editor state.
        function readsState(node: TSESTree.Node, stateNames: Set<string>): boolean {
            return someNode(node, (current) => {
                if (current.type !== TSESTree.AST_NODE_TYPES.Identifier) {
                    return false;
                }
                const isProperty =
                    current.parent.type === TSESTree.AST_NODE_TYPES.MemberExpression &&
                    current.parent.property === current &&
                    !current.parent.computed;
                return current.name === "workspace" || (!isProperty && stateNames.has(current.name));
            });
        }

        function hasStateGuard(fn: FunctionNode, isEditorCallback: boolean): boolean {
            if (fn.body.type !== TSESTree.AST_NODE_TYPES.BlockStatement) {
                return false;
            }
            const stateNames = new Set<string>();
            if (isEditorCallback) {
                for (const param of fn.params) {
                    if (param.type === TSESTree.AST_NODE_TYPES.Identifier) {
                        stateNames.add(param.name);
                    }
                }
            }
            for (const statement of fn.body.body) {
                if (statement.type === TSESTree.AST_NODE_TYPES.VariableDeclaration) {
                    for (const declarator of statement.declarations) {
                        if (declarator.init === null) {
                            continue;
                        }
                        // A `checkCallback` answers synchronously, so a check after an `await` cannot move there.
                        if (awaits(declarator.init)) {
                            return false;
                        }
                        if (
                            declarator.id.type === TSESTree.AST_NODE_TYPES.Identifier &&
                            readsState(declarator.init, stateNames)
                        ) {
                            stateNames.add(declarator.id.name);
                        }
                    }
                    continue;
                }
                if (!isGuard(statement) || awaits(statement.test)) {
                    return false;
                }
                if (readsState(statement.test, stateNames)) {
                    return true;
                }
            }
            return false;
        }

        return {
            CallExpression(node: TSESTree.CallExpression) {
                if (
                    node.callee.type !== TSESTree.AST_NODE_TYPES.MemberExpression ||
                    node.callee.property.type !== TSESTree.AST_NODE_TYPES.Identifier ||
                    node.callee.property.name !== "addCommand" ||
                    node.arguments[0]?.type !== TSESTree.AST_NODE_TYPES.ObjectExpression
                ) {
                    return;
                }

                for (const property of node.arguments[0].properties) {
                    if (
                        property.type !== TSESTree.AST_NODE_TYPES.Property ||
                        property.key.type !== TSESTree.AST_NODE_TYPES.Identifier ||
                        !Object.hasOwn(CHECK_NAMES, property.key.name)
                    ) {
                        continue;
                    }

                    const fn = property.value;
                    if (
                        fn.type !== TSESTree.AST_NODE_TYPES.ArrowFunctionExpression &&
                        fn.type !== TSESTree.AST_NODE_TYPES.FunctionExpression
                    ) {
                        continue;
                    }

                    const name = property.key.name;
                    if (hasStateGuard(fn, name === "editorCallback")) {
                        context.report({
                            node: property.key,
                            messageId: "preferCheck",
                            data: { name, checkName: CHECK_NAMES[name] },
                        });
                    }
                }
            },
        };
    },
});
