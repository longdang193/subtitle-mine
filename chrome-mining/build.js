const fs=require('node:fs'),path=require('node:path');
const src=__dirname, root=path.dirname(src), dest=path.join(root,'build','chrome-mining');
fs.mkdirSync(dest,{recursive:true});
for(const f of ['manifest.json','content.js','content.css','background.js','data/mining.js','data/listening.js','data/sites.js','data/streams.js','data/tagesschau.js','data/typography.js','data/translation.js','data/translation-ui.js','data/transcript-ui.js','page/player-controls.js','page/smart-merge.js','data/smart-merge.js','data/smart-merge-cache.js','data/smart-merge-ui.js']){
 const out=path.join(dest,f);fs.mkdirSync(path.dirname(out),{recursive:true});fs.copyFileSync(path.join(src,f),out);
}
for(const f of ['page/hook.js','data/captions.js','icons/icon16.png','icons/icon32.png','icons/icon48.png','icons/icon128.png']){
 const out=path.join(dest,f);fs.mkdirSync(path.dirname(out),{recursive:true});fs.copyFileSync(path.join(root,'browser-extension',f),out);
}
fs.copyFileSync(path.join(root,'LICENSE'),path.join(dest,'LICENSE'));
fs.copyFileSync(path.join(root,'THIRD_PARTY_NOTICES.md'),path.join(dest,'THIRD_PARTY_NOTICES.md'));
fs.copyFileSync(path.join(src,'README.md'),path.join(dest,'README.md'));
console.log(dest);
