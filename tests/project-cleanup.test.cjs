const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const root=path.resolve(__dirname,'..');
const pkg=require('../package.json');
const lock=require('../package-lock.json');
function walk(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(dir,e.name)):[path.join(dir,e.name)]);}
function graph(){
 const reached=new Set(), external=new Set();
 function visit(file){
  if(reached.has(file))return;reached.add(file);
  if(!/\.(js|jsx|ts|tsx)$/.test(file))return;
  const ast=ts.createSourceFile(file,fs.readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true);
  assert.equal(ast.parseDiagnostics.length,0,file);
  function follow(spec){
   if(spec.startsWith('.')||spec.startsWith('@/')){
    const base=spec.startsWith('@/')?path.join(root,'src',spec.slice(2)):path.resolve(path.dirname(file),spec);
    const target=[base,...['.js','.jsx','.ts','.tsx','/index.js','/index.ts'].map(ext=>base+ext)].find(p=>fs.existsSync(p)&&fs.statSync(p).isFile());
    assert.ok(target,`${file}: missing ${spec}`);visit(target);
   }else external.add(spec.startsWith('@')?spec.split('/').slice(0,2).join('/'):spec.split('/')[0]);
  }
  function scan(node){
   if((ts.isImportDeclaration(node)||ts.isExportDeclaration(node))&&node.moduleSpecifier&&ts.isStringLiteral(node.moduleSpecifier))follow(node.moduleSpecifier.text);
   if(ts.isCallExpression(node)&&node.expression.kind===ts.SyntaxKind.ImportKeyword&&ts.isStringLiteral(node.arguments[0]))follow(node.arguments[0].text);
   ts.forEachChild(node,scan);
  }
  scan(ast);
 }
 visit(path.join(root,'src/main.jsx'));return {reached,external};
}
test('all frontend modules are reachable and local imports resolve',()=>{const {reached}=graph();for(const f of walk(path.join(root,'src')).filter(f=>/\.(js|jsx|ts|tsx)$/.test(f)))assert.ok(reached.has(f),`unreachable: ${f}`);});
test('all frontend imports are declared and no unused direct runtime dependencies remain',()=>{const {external}=graph();assert.deepEqual([...external,'tailwindcss-animate'].sort(),Object.keys(pkg.dependencies).sort());});
test('package manifest matches lockfile and direct test dependency is declared',()=>{assert.deepEqual(pkg.dependencies,lock.packages[''].dependencies);assert.deepEqual(pkg.devDependencies,lock.packages[''].devDependencies);assert.equal(pkg.devDependencies['@tanstack/query-core'],lock.packages['node_modules/@tanstack/query-core'].version);});
test('legacy activation route is retained, Base44 and retired placeholders are absent',()=>{assert.match(fs.readFileSync(path.join(root,'src/App.jsx'),'utf8'),/path="\/ativar-conta"/);for(const file of ['base44','src/pages/Register.jsx','src/lib/surveyEmails.js','src/components/ReminderChecker.jsx'])assert.equal(fs.existsSync(path.join(root,file)),false);});
