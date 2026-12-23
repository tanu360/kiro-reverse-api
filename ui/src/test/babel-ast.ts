import type { parse } from "@babel/parser";

type Program = ReturnType<typeof parse>["program"];
type Statement = Program["body"][number];
type Expression = Extract<Statement, { type: "ExpressionStatement" }>["expression"];
type JSXElement = Extract<Expression, { type: "JSXElement" }>;
type JSXOpeningElement = JSXElement["openingElement"];
type ObjectExpression = Extract<Expression, { type: "ObjectExpression" }>;
type TemplateLiteral = Extract<Expression, { type: "TemplateLiteral" }>;
type VariableDeclaration = Extract<Statement, { type: "VariableDeclaration" }>;
type FunctionParam = Extract<Expression, { type: "ArrowFunctionExpression" }>["params"][number];

type BabelNode =
  | Statement
  | Expression
  | JSXElement["children"][number]
  | JSXOpeningElement
  | JSXOpeningElement["name"]
  | JSXOpeningElement["attributes"][number]
  | ObjectExpression["properties"][number]
  | TemplateLiteral["quasis"][number]
  | VariableDeclaration["declarations"][number]
  | FunctionParam;

export type NodeOf<T extends BabelNode["type"]> = Extract<BabelNode, { type: T }>;

export type AstNode = { type: string; loc?: Program["loc"] };

export function isAstNode(value: unknown): value is AstNode {
  return (
    typeof value === "object" && value !== null && "type" in value && typeof value.type === "string"
  );
}

export function isNode<T extends BabelNode["type"]>(
  node: AstNode | null | undefined,
  type: T,
): node is NodeOf<T> {
  return node?.type === type;
}

export function fields(node: AstNode): [string, unknown][] {
  return Object.entries<unknown>(node);
}
