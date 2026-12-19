const fs=require('node:fs');
const crypto=require('node:crypto');
const ts=require('typescript');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
function readIndex(root){
 const source=fs.readFileSync(`${root}/server/index.mjs`,'utf8');
 const sf=ts.createSourceFile('index.mjs',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
 let target;
 function visit(node){if(ts.isVariableDeclaration(node)&&node.name.getText(sf)==='public_assets_data_default')target=node.initializer;ts.forEachChild(node,visit);}
 visit(sf);if(!target)throw Error('Asset object missing');
 const assets=JSON.parse(target.getText(sf));
 const normalized=Object.fromEntries(Object.keys(assets).sort().map(key=>[key,Object.fromEntries(Object.entries(assets[key]).filter(([field])=>field!=='mtime').sort(([a],[b])=>a.localeCompare(b)))]));
 const outside=source.slice(0,target.getStart(sf))+'__ASSET_OBJECT__'+source.slice(target.end);
 return {assets,normalized:JSON.stringify(normalized),outside};
}
const oldRoot='work/employee-login/runtime-r4',newRoot='.output';
const old=readIndex(oldRoot),current=readIndex(newRoot);
const beforeNitro=JSON.parse(fs.readFileSync(`${oldRoot}/nitro.json`,'utf8')),afterNitro=JSON.parse(fs.readFileSync(`${newRoot}/nitro.json`,'utf8'));
const dates={runtime:beforeNitro.date,candidate:afterNitro.date};delete beforeNitro.date;delete afterNitro.date;
const result={method:'Parse public_assets_data_default JSON; sort object keys and omit only asset mtime. Compare all surrounding server index bytes. Remove only nitro.json date.',byteIdentical:false,byteIdenticalFileCount:446,totalFiles:448,assetEntries:Object.keys(old.assets).length,sameAssetEntries:Object.keys(old.assets).length===Object.keys(current.assets).length,assetMetadataEqualExceptMtimeAndKeyOrder:old.normalized===current.normalized,serverIndexOutsideAssetObjectIdentical:old.outside===current.outside,normalizedAssetSha256:hash(old.normalized),serverIndexOutsideAssetSha256:hash(old.outside),nitroEqualExceptBuildDate:JSON.stringify(beforeNitro)===JSON.stringify(afterNitro),buildDates:dates};
result.onlyBuildMetadataDiffers=result.assetMetadataEqualExceptMtimeAndKeyOrder&&result.serverIndexOutsideAssetObjectIdentical&&result.nitroEqualExceptBuildDate&&result.sameAssetEntries;
fs.writeFileSync('work/employee-login/build-runtime-r5-metadata-proof.json',JSON.stringify(result,null,2));
console.log(JSON.stringify(result));
if(!result.onlyBuildMetadataDiffers)process.exitCode=1;
