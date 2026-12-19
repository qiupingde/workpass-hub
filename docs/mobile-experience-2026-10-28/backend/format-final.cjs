const fs = require('node:fs');
const crypto = require('node:crypto');
const cp = require('node:child_process');
const ts = require('typescript');
const target = 'src/modules/hr/core/employee-login.ts';
const out = 'work/employee-login';
const before = fs.readFileSync(target, 'utf8');
fs.writeFileSync(`${out}/employee-login.before-format.ts.txt`, before);
cp.execFileSync(process.execPath, ['node_modules/prettier/bin/prettier.cjs', '--write', target], {stdio:'inherit'});
const after = fs.readFileSync(target, 'utf8');
fs.writeFileSync(`${out}/employee-login.after-format.ts.txt`, after);
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
function canonical(source) {
  const sf=ts.createSourceFile(target,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
  if(sf.parseDiagnostics.length) throw Error('TypeScript parse diagnostic');
  const visit=node=>({kind:node.kind,...(ts.isIdentifier(node)||ts.isPrivateIdentifier(node)||ts.isLiteralExpression(node)?{text:node.text}:{}),children:node.getChildren(sf).map(visit)});
  return JSON.stringify(visit(sf));
}
const beforeAst=canonical(before),afterAst=canonical(after);
const result={target,beforeSha256:hash(before),afterSha256:hash(after),method:'TypeScript syntax-kind/token-text tree, with positions and trivia excluded',beforeAstSha256:hash(beforeAst),afterAstSha256:hash(afterAst),astEqual:beforeAst===afterAst};
fs.writeFileSync(`${out}/format-proof-r5.json`,JSON.stringify(result,null,2));
if(!result.astEqual)throw Error('AST changed');
console.log(JSON.stringify(result));
