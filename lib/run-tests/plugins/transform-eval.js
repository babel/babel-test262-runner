"use strict";

let transpile; // = require("../transpile"); Circular dependency

module.exports = function ({ types: t }) {
  transpile = transpile || require("../transpile");

  // `(0, eval)(...)`, as test262 writes indirect eval calls.
  function isIndirectEval(callee) {
    if (!t.isSequenceExpression(callee)) return false;
    const { expressions } = callee;
    return t.isIdentifier(expressions[expressions.length - 1], { name: "eval" });
  }

  return {
    name: "babel-test262/transform-eval",
    visitor: {
      CallExpression(path) {
        const { node } = path;
        const indirect = isIndirectEval(node.callee);
        if (!indirect && !t.isIdentifier(node.callee, { name: "eval" })) return;

        const arg = node.arguments[0];
        if (!t.isStringLiteral(arg)) return;

        // Indirect eval code is a global script, which is only strict when it
        // has a directive itself, so it can be compiled on its own.
        const isModule =
          !indirect && path.find(p => p.isProgram()).node.sourceType === "module";
        const isStrict = !indirect && path.isInStrictMode();
        try {
          arg.value = transpile(arg.value, { isModule, isStrict });
        } catch (e) {
          if (e.code === "BABEL_PARSE_ERROR") {
            // transform `eval("const invalid")` to `eval("throw new SyntaxError()")`
            arg.value = "throw new SyntaxError(" + JSON.stringify(e.message) + ")";
          } else {
            // todo: Can we construct TypeError / ReferenceError from the raw error message?
            arg.value = "throw new Error("  + JSON.stringify(e.message) +  ")"
          }
        }
      },
    },
  };
};
